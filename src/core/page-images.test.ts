import { expect, it } from 'vitest';
import {
  isPageAsset,
  MAX_INDEX_BYTES,
  pageAssetKeys,
  pageBoxes,
  pageImageKey,
  pageIndexKey,
  pageZoomKey,
  zoomSize,
} from './page-images';

it('checks the page count and dimensions before using the image index', () => {
  const a = { width: 595.276, height: 841.89 };
  const b = { width: 800, height: 400 };
  expect(pageBoxes([a, b], 2)).toEqual([a, b]);
  for (const x of [
    null,
    [],
    [a],
    [a, null],
    [a, { width: 0, height: 1 }],
    [a, { width: Infinity, height: 2 }],
  ]) {
    expect(pageBoxes(x, 2)).toBeUndefined();
  }
  expect(pageBoxes(Array(49).fill(b), 49)).toBeUndefined();
});

it('keeps all generated pages and their index out of the long-lived cache and deletes them with the PDF', () => {
  const key = 'uploads/issue.pdf';
  expect(pageAssetKeys('uploads/photo.jpg')).toEqual([]);
  const keys = pageAssetKeys(key);
  expect(keys).toContain(pageIndexKey(key));
  expect(keys).toContain(pageImageKey(key, 48));
  expect(keys).toContain(pageZoomKey(key, 48));
  expect(keys.every(isPageAsset)).toBe(true);
  expect(isPageAsset('uploads/photo.w480.webp')).toBe(false);
});

it('rounds only the short side up and validates the entire tile directory', () => {
  const a = { width: 400, height: 600 };
  expect(zoomSize(a)).toEqual({ width: 2747, height: 4120 });
  expect(zoomSize({ width: 600, height: 400 })).toEqual({ width: 4120, height: 2747 });
  const tiles = Array(15).fill(200);
  expect(pageBoxes([{ ...a, tiles }, a], 2)).toEqual([{ ...a, tiles }, a]);
  for (const bad of [
    null,
    'x',
    [],
    tiles.slice(1),
    [...tiles, 200],
    ...[0, 27, 100.5, 6000000, '60'].map((x) => [x, ...tiles.slice(1)]),
    Array(15).fill(3000000),
  ]) {
    expect(pageBoxes([{ ...a, tiles: bad }], 1)).toBeUndefined();
  }
  const full = Array(48).fill({
    width: 999.123456789,
    height: 999.123456789,
    tiles: Array(25).fill(1000000),
  });
  expect(pageBoxes(full, 48)).toEqual(full);
  expect(JSON.stringify(full).length).toBeLessThan(MAX_INDEX_BYTES);
});

it('requires a complete standard grid and checks the optional high-resolution grid separately', () => {
  const box = { width: 400, height: 600, tiles: Array(15).fill(200), hdTiles: Array(48).fill(400) };
  expect(zoomSize(box, true)).toEqual({ width: 5462, height: 8192 });
  expect(pageBoxes([box], 1)).toEqual([box]);
  expect(pageBoxes([{ ...box, tiles: undefined }], 1)).toBeUndefined();
  expect(pageBoxes([{ ...box, hdTiles: box.tiles }], 1)).toBeUndefined();
  expect(pageBoxes([{ ...box, hdTiles: Array(48).fill(4000000) }], 1)).toBeUndefined();
  const hdKey = pageZoomKey('issue.pdf', 48, true);
  expect(isPageAsset(hdKey)).toBe(true);
  expect(pageAssetKeys('issue.pdf')).toContain(hdKey);
});
