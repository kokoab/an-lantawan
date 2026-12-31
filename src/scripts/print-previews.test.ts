import { beforeEach, expect, it, vi } from 'vitest';
import { fitPages, type PageBox } from '../core/reader';
import { turnSlot } from '../core/turn-sheet';

const state = vi.hoisted(() => ({
  boxes: [] as { width: number; height: number }[],
  destroy: vi.fn(async () => {}),
  bitmaps: [] as { width: number; height: number }[],
}));
vi.mock('./reader/pdf', () => ({
  openLocalPdf: () => ({
    promise: Promise.resolve({ numPages: state.boxes.length }),
    destroy: state.destroy,
  }),
  rasterize: async (
    _: unknown,
    [number]: number[],
    area: PageBox,
    density: number,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted();
    const box = state.boxes[number - 1];
    const [{ width, height }] = fitPages([box], area);
    const canvas = {
      toBlob(done: BlobCallback, type: string) {
        done(new Blob(['page'], { type }));
      },
      width: Math.ceil(width * density),
      height: Math.ceil(height * density),
    };
    state.bitmaps.push(canvas);
    return [{ canvas, width, height, page: { getViewport: () => box, cleanup() {} } }];
  },
}));

const { createPrintPreviews } = await import('./print-previews');
const file = new File(['%PDF-1.7'], 'issue.pdf');
const context = { fillStyle: '', imageSmoothingQuality: '', fillRect: vi.fn(), drawImage: vi.fn() };
const encoded: PageBox[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  state.bitmaps.length = encoded.length = 0;
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob(done: BlobCallback, type: string) {
        encoded.push({ width: this.width, height: this.height });
        done(new Blob(['jpeg'], { type }));
      },
    }),
  });
});

it('centres mixed pages on white without stretching them', async () => {
  const tall = { width: 200, height: 400 };
  const wide = { width: 600, height: 300 };
  const a4 = { width: 595.28, height: 841.89 };
  state.boxes = [tall, wide, a4, tall, wide];
  const result = await createPrintPreviews(file, new AbortController().signal);
  expect(result?.sheet?.type).toBe('image/jpeg');
  expect(
    result?.pages.map(({ image, width, height }) => {
      expect(image.type).toBe('image/webp');
      return { width, height };
    }),
  ).toEqual(state.boxes);
  expect(encoded).toEqual([{ width: 1536, height: 1024 }]);
  expect(context.fillStyle).toBe('#fff');
  expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1536, 1024);
  // Only the slot is given, so the whole bitmap is used, even where it was rounded up.
  const drawn = context.drawImage.mock.calls.map((call) => call.slice(1));
  expect(drawn[0]).toEqual([64, 0, 256, 512]);
  expect(drawn[1]).toEqual([384, 160, 384, 192]);
  expect(drawn[2]).toEqual(Object.values(turnSlot(3, a4)));
  expect(drawn[4]).toEqual([0, 672, 384, 192]);
  expect(state.bitmaps.every(({ width }) => width === 0)).toBe(true);
  expect(state.destroy).toHaveBeenCalledOnce();
});

it('optimizes a single page without a grid and skips issues beyond the limit', async () => {
  const box = { width: 1, height: 1 };
  state.boxes = [box];
  const { signal } = new AbortController();
  const single = await createPrintPreviews(file, signal);
  expect(single?.pages).toHaveLength(1);
  expect(single?.sheet).toBeNull();
  state.boxes = Array(49).fill(box);
  expect(await createPrintPreviews(file, signal)).toBeNull();
  expect(state.bitmaps).toHaveLength(1);
  expect(state.destroy).toHaveBeenCalledTimes(2);
});

it('stops between pages and frees the document', async () => {
  state.boxes = Array(3).fill({ width: 1, height: 1 });
  const stop = new AbortController();
  context.drawImage.mockImplementationOnce(() => stop.abort());
  await expect(createPrintPreviews(file, stop.signal)).rejects.toThrow(/abort/i);
  expect(state.bitmaps).toHaveLength(1);
  expect(state.destroy).toHaveBeenCalledOnce();
  expect(encoded).toHaveLength(0);
});
