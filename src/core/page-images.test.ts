import { expect, it } from 'vitest';
import { isPageAsset, pageAssetKeys, pageBoxes, pageImageKey, pageIndexKey } from './page-images';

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
  expect(keys.every(isPageAsset)).toBe(true);
  expect(isPageAsset('uploads/photo.w480.webp')).toBe(false);
});
