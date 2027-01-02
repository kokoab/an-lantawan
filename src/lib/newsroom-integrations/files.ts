import { imageSize } from 'image-size';
import { sniff } from '../../core/media';
import { NewsroomError } from '../../core/newsroom-rules';

export const maxWorkingFile = 20 * 1024 * 1024;
export const invalidFile = () =>
  new NewsroomError('Choose a valid photo, PDF, PSD, MP4, MOV, M4A, MP3 or WAV file up to 20 MB.');
export async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('');
}

function workingType(bytes: Uint8Array, ext: string) {
  const type = sniff(bytes);
  if (type) {
    if (type.ext !== ext && !(type.ext === 'jpg' && ext === 'jpeg')) throw invalidFile();
    if (type.kind === 'image') {
      try {
        const { width, height, type: format } = imageSize(bytes);
        if (!width || !height || format !== type.ext) throw invalidFile();
      } catch {
        throw invalidFile();
      }
      return { mime: type.mime, kind: 'drive-image' };
    }
    if (new TextDecoder().decode(bytes.subarray(-1024)).includes('%%EOF'))
      return { mime: type.mime, kind: 'drive-file' };
    throw invalidFile();
  }
  if (bytes.length < 16) throw invalidFile();
  const tag = (start: number, len = 4) =>
    String.fromCharCode(...bytes.subarray(start, start + len));
  if (ext === 'psd' && tag(0) === '8BPS' && bytes[4] === 0 && bytes[5] === 1)
    return { mime: 'image/vnd.adobe.photoshop', kind: 'drive-file' };
  if (tag(4) === 'ftyp') {
    const brand = tag(8);
    if (ext === 'mov' && brand === 'qt  ') return { mime: 'video/quicktime', kind: 'drive-video' };
    if (ext === 'mp4' && /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(brand))
      return { mime: 'video/mp4', kind: 'drive-video' };
    if (ext === 'm4a' && ['M4A ', 'isom', 'mp42'].includes(brand))
      return { mime: 'audio/mp4', kind: 'drive-file' };
  }
  if (ext === 'wav' && tag(0) === 'RIFF' && tag(8) === 'WAVE')
    return { mime: 'audio/wav', kind: 'drive-file' };
  if (ext === 'mp3' && (tag(0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 0xe6) === 0xe2)))
    return { mime: 'audio/mpeg', kind: 'drive-file' };
  throw invalidFile();
}
export async function workingFile(file: File) {
  const name = file.name.trim();
  if (
    !file.size ||
    file.size > maxWorkingFile ||
    name.length > 250 ||
    !name.includes('.') ||
    /[\\/\p{Cc}\p{Cf}]/u.test(name)
  )
    throw invalidFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = workingType(bytes, name.slice(name.lastIndexOf('.') + 1).toLowerCase());
  return { ...type, bytes, name, hash: await digest(bytes) };
}
