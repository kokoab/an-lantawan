export interface PageBox {
  width: number;
  height: number;
}

/** PDF.js supplies the visible CropBox, UserUnit and rotation through getViewport. */
export function fitPages(boxes: PageBox[], available: PageBox) {
  const width = boxes.reduce((sum, box) => sum + box.width, 0);
  const height = Math.max(...boxes.map((box) => box.height));
  const scale = Math.min(available.width / width, available.height / height);
  return boxes.map((box) => ({ width: box.width * scale, height: box.height * scale }));
}

/** Preserve the actual selected page, even when a wider screen pairs it with another. */
export function spread(page: number, count: number, single: boolean) {
  if (single || page === 1) return [page];
  const left = page - (page % 2);
  return left < count ? [left, left + 1] : [left];
}

export function adjacent(pages: number[], count: number, direction: number) {
  return direction > 0 ? Math.min(count, pages[pages.length - 1] + 1) : Math.max(1, pages[0] - 1);
}

export const AUDIO_LIMIT = 12 * 1024 * 1024;

/** Check an MPEG Layer III frame after the optional ID3 tag, or a RIFF/WAVE header. */
export function audioType(bytes: Uint8Array) {
  if (bytes.length < 12 || bytes.length > AUDIO_LIMIT) return null;
  const tag = (start: number, size: number) =>
    String.fromCharCode(...bytes.subarray(start, start + size));
  if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WAVE' && bytes.length >= 44 && tag(12, 4) === 'fmt ') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (
      view.getUint32(4, true) + 8 !== bytes.length ||
      view.getUint32(16, true) < 16 ||
      ![1, 3, 65534].includes(view.getUint16(20, true)) ||
      !view.getUint16(22, true) ||
      !view.getUint32(24, true)
    )
      return null;
    for (let pos = 12; pos + 8 <= bytes.length; ) {
      const length = view.getUint32(pos + 4, true);
      if (pos + 8 + length > bytes.length) return null;
      if (tag(pos, 4) === 'data' && length > 0) return { mime: 'audio/wav', ext: 'wav' };
      pos += 8 + length + (length % 2);
    }
    return null;
  }
  let i = 0;
  if (tag(0, 3) === 'ID3') {
    if (bytes[3] < 2 || bytes[3] > 4 || bytes.subarray(6, 10).some((n) => n >= 128)) return null;
    i = 10 + bytes.subarray(6, 10).reduce((size, n) => size * 128 + n, 0);
    if (bytes[3] === 4 && bytes[5] & 16) i += 10;
  }
  return i + 24 <= bytes.length &&
    bytes[i] === 255 &&
    (bytes[i + 1] & 230) === 226 &&
    (bytes[i + 1] & 24) !== 8 &&
    bytes[i + 2] >> 4 > 0 &&
    bytes[i + 2] >> 4 < 15 &&
    (bytes[i + 2] & 12) !== 12
    ? { mime: 'audio/mpeg', ext: 'mp3' }
    : null;
}

/** A single HTTP byte range, including suffix and open-ended forms. */
export function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (offset > end || offset >= size) return null;
  return { offset, length: end - offset + 1 };
}
