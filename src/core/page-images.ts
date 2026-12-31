import type { PageBox } from './reader';
import { TURN_LIMIT } from './turn-sheet';

export const PAGE_EDGE = 1800;
export const TILE_EDGE = 1024;
export const ZOOM_EDGE = 4120;
export const HD_EDGE = 8192;
export const MAX_INDEX_BYTES = 40 * 1024;
export const MAX_ZOOM_BYTES = 32 * 1024 * 1024;
const MAX_TILE_BYTES = 5 * 1024 * 1024;
const MAX_TILES = Math.ceil(HD_EDGE / TILE_EDGE) ** 2;

export interface PageImageBox extends PageBox {
  /** Byte lengths in row-major order within this page's zoom file. */
  tiles?: number[];
  /** Optional second grid for zoom beyond the original 4,120 pixels. */
  hdTiles?: number[];
}

export const pageIndexKey = (pdf: string) => `${pdf}.pages.json`;
export const pageImageKey = (pdf: string, n: number) => `${pdf}.p${n}.webp`;
export const pageZoomKey = (pdf: string, n: number, hd = false) =>
  `${pdf}.p${n}${hd ? '.hd' : ''}.zoom`;
export const isPageAsset = (key: string) =>
  /\.pdf\.p(?:ages\.json|\d+\.(?:webp|(?:hd\.)?zoom))$/i.test(key);

export function pageAssetKeys(key: string) {
  if (!key.toLowerCase().endsWith('.pdf')) return [];
  return [
    pageIndexKey(key),
    ...Array.from({ length: TURN_LIMIT }, (_, i) => pageImageKey(key, i + 1)),
    ...Array.from({ length: TURN_LIMIT }, (_, i) => pageZoomKey(key, i + 1)),
    ...Array.from({ length: TURN_LIMIT }, (_, i) => pageZoomKey(key, i + 1, true)),
  ];
}

export function zoomSize({ width, height }: PageBox, hd = false): PageBox {
  const edge = hd ? HD_EDGE : ZOOM_EDGE;
  const longest = Math.max(width, height);
  const scale = (n: number) => Math.max(1, Math.ceil((n / longest) * edge));
  return { width: scale(width), height: scale(height) };
}

function validTiles(box: PageBox, tiles: unknown, hd = false): tiles is number[] {
  const { width, height } = zoomSize(box, hd);

  if (
    !Array.isArray(tiles) ||
    tiles.length !== Math.ceil(width / TILE_EDGE) * Math.ceil(height / TILE_EDGE)
  )
    return false;
  let total = 0;
  for (const size of tiles) {
    if (!Number.isInteger(size) || size < 26 || size > MAX_TILE_BYTES || size % 2) return false;
    total += size;
  }
  return total <= MAX_ZOOM_BYTES;
}

/** The optional index records the original PDF viewports, including rotated and mixed-size pages. */
export function pageBoxes(value: unknown, count: number | null): PageImageBox[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length !== count || value.length > TURN_LIMIT)
    return;
  const valid = (size: unknown) => typeof size === 'number' && size > 0 && Number.isFinite(size);
  const boxes: PageImageBox[] = [];
  for (const box of value) {
    if (!valid(box?.width) || !valid(box?.height)) return;
    const { width, height, tiles, hdTiles } = box;
    if (tiles !== undefined && !validTiles(box, tiles)) return;
    if (hdTiles !== undefined && (!tiles || !validTiles(box, hdTiles, true))) return;
    boxes.push({ width, height, ...(tiles && { tiles }), ...(hdTiles && { hdTiles }) });
  }
  return boxes;
}

/** Read the single VP8L chunk of each simple WebP, including RIFF's even-byte padding. */
export function zoomPack(bytes: Uint8Array, hd = false): PageImageBox | undefined {
  const edge = hd ? HD_EDGE : ZOOM_EDGE;

  if (!bytes.length || bytes.length > MAX_ZOOM_BYTES) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const sizes: PageBox[] = [];
  const tiles: number[] = [];
  let area = 0;
  for (let pos = 0; pos < bytes.length; ) {
    if (tiles.length >= MAX_TILES || pos + 26 > bytes.length) return;
    const tag = (offset: number) =>
      String.fromCharCode(...bytes.subarray(pos + offset, pos + offset + 4));
    if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || tag(12) !== 'VP8L' || bytes[pos + 20] !== 0x2f)
      return;
    const length = view.getUint32(pos + 4, true) + 8;
    const chunk = view.getUint32(pos + 16, true);
    if (
      chunk < 6 ||
      length !== 20 + chunk + (chunk % 2) ||
      length > MAX_TILE_BYTES ||
      pos + length > bytes.length
    )
      return;
    const bits = view.getUint32(pos + 21, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    if (bits >>> 29 || width > TILE_EDGE || height > TILE_EDGE) return;
    area += width * height;
    sizes.push({ width, height });
    tiles.push(length);
    pos += length;
  }
  // The upload has no viewport yet. Total pixel count gives the shorter edge.
  const short = area / edge;
  if (!Number.isInteger(short) || short > edge) return;
  for (const [width, height] of [
    [short, edge],
    [edge, short],
  ]) {
    const columns = Math.ceil(width / TILE_EDGE);
    if (sizes.length !== columns * Math.ceil(height / TILE_EDGE)) continue;
    if (
      sizes.every(
        (tile, i) =>
          tile.width === Math.min(TILE_EDGE, width - (i % columns) * TILE_EDGE) &&
          tile.height === Math.min(TILE_EDGE, height - Math.floor(i / columns) * TILE_EDGE),
      )
    )
      return { width, height, tiles };
  }
}
