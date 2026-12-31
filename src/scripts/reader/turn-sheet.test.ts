import { afterEach, expect, it, vi } from 'vitest';
import { turnSheetSize, turnSlot } from '../../core/turn-sheet';
import { loadTurnSheet, releaseTurnSheet, turnPreview } from './turn-sheet';

it('accepts only 2–48 pages with four columns and whole rows', () => {
  for (const count of [1, 49, 2.5]) expect(turnSheetSize(count)).toBeNull();
  expect(turnSheetSize(2)).toEqual({ width: 1536, height: 512 });
  expect(turnSheetSize(5)).toEqual({ width: 1536, height: 1024 });
  expect(turnSheetSize(48)).toEqual({ width: 1536, height: 6144 });
});

it('centres portrait and landscape artwork in one-based slots', () => {
  expect(turnSlot(4, { width: 200, height: 400 })).toEqual({
    x: 1216,
    y: 0,
    width: 256,
    height: 512,
  });
  expect(turnSlot(5, { width: 600, height: 300 })).toEqual({
    x: 0,
    y: 672,
    width: 384,
    height: 192,
  });
});

afterEach(() => vi.unstubAllGlobals());

it('ignores missing, corrupt and incorrectly sized optional sheets', async () => {
  const decode = vi.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValue(undefined);
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1536;
      naturalHeight = 512;
      decode = decode;
    },
  );
  expect(await loadTurnSheet('/media/issue.pdf', 49)).toBeUndefined();
  expect(await loadTurnSheet('blob:local-preview', 4)).toBeUndefined();
  expect(decode).not.toHaveBeenCalled();
  expect(await loadTurnSheet('/media/issue.pdf', 4)).toBeUndefined();
  expect(await loadTurnSheet('/media/issue.pdf', 5)).toBeUndefined();
  expect(await loadTurnSheet('/media/issue.pdf', 4)).toMatchObject({
    src: '/media/issue.pdf.turns.jpg',
  });
});

function phoneSheet(height = 3072) {
  const bitmap = { width: 768, height, close: vi.fn() };
  const blob = new Blob();
  const fetch = vi.fn(async () => ({ ok: true, blob: async () => blob }));
  const decode = vi.fn(async () => bitmap);
  vi.stubGlobal('Image', class {});
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('createImageBitmap', decode);
  return { bitmap, blob, fetch, decode };
}

it('keeps a 48-page phone preview at 9 MiB and crops the final slot without moving the paper', async () => {
  const { bitmap, blob, fetch, decode } = phoneSheet();
  const sheet = await loadTurnSheet('/media/issue.pdf', 48, true);
  expect(fetch).toHaveBeenCalledWith('/media/issue.pdf.turns.jpg');
  expect(decode).toHaveBeenCalledWith(blob, { resizeWidth: 768, resizeQuality: 'high' });
  expect(sheet).toBe(bitmap);
  if (!sheet) throw new Error('Missing bitmap');
  const drawImage = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage }) }) });
  const page = { pageNumber: 48, getViewport: () => ({ width: 200, height: 400 }) };
  const [preview] = turnPreview(sheet, [page] as Parameters<typeof turnPreview>[1], {
    width: 350,
    height: 600,
  });
  expect(preview).toMatchObject({
    number: 48,
    width: 300,
    height: 600,
    canvas: { width: 128, height: 256 },
  });
  expect(drawImage).toHaveBeenCalledWith(bitmap, 608, 2816, 128, 256, 0, 0, 128, 256);
  releaseTurnSheet(sheet);
  expect(bitmap.close).toHaveBeenCalledOnce();
});

it('discards mismatched phone sheets and tolerates unavailable bitmap decoding', async () => {
  const { bitmap, fetch } = phoneSheet(2816);
  expect(await loadTurnSheet('/media/issue.pdf', 48, true)).toBeUndefined();
  expect(bitmap.close).toHaveBeenCalledOnce();
  vi.stubGlobal('createImageBitmap', undefined);
  expect(await loadTurnSheet('/media/issue.pdf', 48, true)).toBeUndefined();
  expect(fetch).toHaveBeenCalledOnce();
});
