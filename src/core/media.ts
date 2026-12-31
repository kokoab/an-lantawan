import { slugify } from './slug';

/** Upload rules: which files the admin accepts, how big, and where they're stored in R2. */

export const MAX_BYTES = { image: 10 * 1024 * 1024, pdf: 80 * 1024 * 1024 } as const;

/** FormData buffers files. Large issues use the streaming endpoint instead. */
export const MAX_FORM_BYTES = 24 * 1024 * 1024;
export const acceptsFileForm = (request: Request) => {
  const length = Number(request.headers.get('Content-Length'));
  return Number.isSafeInteger(length) && length > 0 && length <= MAX_FORM_BYTES;
};

export type MediaKind = keyof typeof MAX_BYTES;
export interface FileType {
  kind: MediaKind;
  mime: string;
  ext: string;
}

const startsWith = (bytes: Uint8Array, sig: number[], offset = 0) =>
  sig.every((b, i) => bytes[offset + i] === b);

/**
 * What a file really is, from its first bytes rather than its name or the browser's claim.
 * SVG and HTML are refused: they can carry scripts.
 */
export function sniff(bytes: Uint8Array): FileType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff]))
    return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: 'image', mime: 'image/png', ext: 'png' };
  }
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38]))
    return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]))
    return { kind: 'pdf', mime: 'application/pdf', ext: 'pdf' };
  return null;
}

export type UploadCheck = { ok: true; type: FileType } | { ok: false; error: string };

const mb = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

/** Whether an upload is allowed: a known type, not empty, and under its size limit. */
export function checkUpload(bytes: Uint8Array, want?: MediaKind): UploadCheck {
  if (bytes.byteLength === 0) return { ok: false, error: 'That file is empty.' };
  const type = sniff(bytes);
  if (!type) return { ok: false, error: 'Upload a JPG, PNG, WebP or GIF photo, or a PDF.' };
  if (want && type.kind !== want) {
    return { ok: false, error: want === 'pdf' ? 'Upload a PDF here.' : 'Upload a photo here.' };
  }
  if (bytes.byteLength > MAX_BYTES[type.kind]) {
    return {
      ok: false,
      error: `Keep ${type.kind === 'pdf' ? 'PDFs' : 'photos'} under ${mb(MAX_BYTES[type.kind])}.`,
    };
  }
  return { ok: true, type };
}

/**
 * The R2 key for an upload: dated folders and a random part, so names never clash and a
 * replaced file never reuses a cached URL. The readable part comes from the file name.
 */
export function uploadKey(
  fileName: string,
  type: FileType | { mime: string; ext: string },
  now: Date,
  random: string,
) {
  const base = slugify(fileName.replace(/\.[a-z0-9]{2,5}$/i, '')).slice(0, 60) || 'file';
  const month = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `uploads/${month}/${random}-${base}.${type.ext}`;
}

/**
 * Smaller copies saved beside each photo, so phones don't download a desktop-sized file.
 * Each is a WebP next to the original: uploads/2026/11/abc-photo.jpg → abc-photo.w960.webp.
 */
export const PHOTO_WIDTHS = [480, 960, 1600] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

export const isPhotoWidth = (n: number): n is PhotoWidth =>
  (PHOTO_WIDTHS as readonly number[]).includes(n);

/** The R2 key of a photo's smaller copy. */
export const variantKey = (key: string, width: PhotoWidth) =>
  `${key.replace(/\.[a-z0-9]{2,5}$/i, '')}.w${width}.webp`;

/**
 * Which smaller copies are worth making for a photo this wide: only ones narrower than
 * the original. GIFs keep their animation, so they get none. Unknown width: all of them.
 */
export function variantWidths(width: number | null, mime: string): PhotoWidth[] {
  if (mime === 'image/gif') return [];
  return PHOTO_WIDTHS.filter((w) => width === null || w < width);
}

/** The file name an editor recognises, from a stored key: no folders, no random prefix. */
export const uploadName = (key: string) =>
  (key.split('/').pop() ?? key).replace(/^[a-z0-9]{10}-/, '');

const CHUNK = 1 << 20;
const OVERLAP = 512;
const text = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};

/**
 * How many pages a PDF has, read from its page tree: the largest /Count on a /Pages node,
 * or else the number of /Page objects. Null when the tree is compressed out of sight
 * (newer PDFs can hide it in object streams); the editor types the number then. Reads a
 * megabyte at a time so a 50 MB file is never one big string.
 */
export function pdfPageCount(bytes: Uint8Array): number | null {
  let most = 0;
  let pages = 0;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const chunk = text(bytes.subarray(start, Math.min(bytes.length, start + CHUNK + OVERLAP)));
    // Only matches that start in this chunk count; the overlap is for ones cut at the edge.
    const mine = (m: RegExpMatchArray) => (m.index ?? 0) < CHUNK;
    for (const m of chunk.matchAll(
      /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g,
    )) {
      if (mine(m)) most = Math.max(most, Number(m[1] ?? m[2]));
    }
    for (const m of chunk.matchAll(/\/Type\s*\/Page(?![A-Za-z])/g)) if (mine(m)) pages++;
  }
  const n = most || pages;
  return n > 0 && n < 10_000 ? n : null;
}
