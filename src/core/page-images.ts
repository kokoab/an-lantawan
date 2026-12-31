import type { PageBox } from './reader';
import { TURN_LIMIT } from './turn-sheet';

export const PAGE_EDGE = 1800;
export const pageIndexKey = (pdf: string) => `${pdf}.pages.json`;
export const pageImageKey = (pdf: string, n: number) => `${pdf}.p${n}.webp`;
export const isPageAsset = (key: string) => /\.pdf\.p(?:ages\.json|\d+\.webp)$/i.test(key);

export function pageAssetKeys(key: string) {
  if (!key.toLowerCase().endsWith('.pdf')) return [];
  return [
    pageIndexKey(key),
    ...Array.from({ length: TURN_LIMIT }, (_, i) => pageImageKey(key, i + 1)),
  ];
}

/** The optional index records the original PDF viewports, including rotated and mixed-size pages. */
export function pageBoxes(value: unknown, count: number | null): PageBox[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length !== count || value.length > TURN_LIMIT)
    return;
  const valid = (size: unknown) => typeof size === 'number' && size > 0 && Number.isFinite(size);
  if (value.every((box) => valid(box?.width) && valid(box?.height))) {
    return value.map(({ width, height }) => ({ width, height }));
  }
}
