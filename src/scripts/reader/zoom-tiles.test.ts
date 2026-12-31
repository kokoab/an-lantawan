import { afterEach, expect, it, vi } from 'vitest';
import { zoomCache, zoomRenderer } from './zoom-tiles';

afterEach(() => vi.unstubAllGlobals());

const box = { width: 2060, height: 4120, tiles: Array.from({ length: 15 }, (_, i) => 30 + i * 2) };

function setup() {
  const drawImage = vi.fn();
  const close = vi.fn();
  const canvas = {
    width: 400,
    height: 400,
    getContext: () => ({ drawImage }),
  } as unknown as HTMLCanvasElement;
  const read = vi.fn(async (_: string, init: RequestInit) => {
    const range = (init.headers as { Range: string }).Range;
    const [start, end] = range.slice(6).split('-').map(Number);
    return new Response(new Uint8Array(end - start + 1), {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${end}/660` },
    });
  });
  vi.stubGlobal('fetch', read);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1024, height: 1024, close }));
  const cache = zoomCache();
  const render = zoomRenderer('/media/file.pdf', 2, box, cache);
  if (!render) throw new Error('Missing renderer');
  const controller = new AbortController();
  const zoom = (x: number, y: number) => render(canvas, 2060, 4120, -x, -y, controller.signal);
  return { read, drawImage, close, zoom, cache, controller };
}

it('uses the byte range of the visible tile, reuses it on pan and releases decoded pixels', async () => {
  const { zoom, read, drawImage, close, cache } = setup();
  await zoom(1124, 1124);
  expect(read).toHaveBeenCalledWith(
    '/media/file.pdf.p2.zoom',
    expect.objectContaining({ headers: { Range: 'bytes=132-169' } }),
  );
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), -100, -100, 1024, 1024);
  await zoom(1100, 1150);
  expect(read).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledTimes(2);
  cache.clear();
  await zoom(1100, 1150);
  expect(read).toHaveBeenCalledTimes(2);
});

it('draws adjacent regions edge to edge without fetching off-screen tiles', async () => {
  const { zoom, read, drawImage } = setup();
  await zoom(800, 0);
  expect(read).toHaveBeenCalledTimes(2);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), -800, 0, 1024, 1024);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 224, 0, 1024, 1024);
});
it('rejects an unbounded response and stops fetching on cancellation', async () => {
  const { zoom, read, controller, drawImage } = setup();
  read.mockResolvedValueOnce(new Response('full file'));
  await expect(zoom(0, 0)).rejects.toThrow(/unavailable/);
  controller.abort();
  await expect(zoom(100, 100)).rejects.toThrow();
  expect(read).toHaveBeenCalledOnce();
  expect(drawImage).not.toHaveBeenCalled();
  expect(zoomRenderer('/file.pdf', 1, { width: 600, height: 900 }, zoomCache())).toBeUndefined();
});

it('starts in the middle of a large crop and reports progress for each tile', async () => {
  const { read } = setup();
  const progress = vi.fn();
  const canvas = {
    width: 1024,
    height: 3072,
    getContext: () => ({ drawImage: vi.fn() }),
  } as unknown as HTMLCanvasElement;
  const render = zoomRenderer('/file.pdf', 1, box, zoomCache());
  await render?.(canvas, 2060, 4120, 0, 0, new AbortController().signal, progress);
  expect(read.mock.calls[0][1].headers).toEqual({ Range: 'bytes=96-131' });
  expect(progress).toHaveBeenCalledTimes(3);
});

it.each([true, false])(
  'falls back to the PDF only for active zooms (cancel=%s)',
  async (cancel) => {
    const { sharpen } = await import('./detail');
    const controller = new AbortController();
    const draw = vi.fn();
    const pdfPage = vi.fn(async () => ({
      getViewport: () => ({ width: 300 }),
      render: () => ({ promise: Promise.resolve() }),
    }));
    const sheet = {
      page: {
        pdfPage,
        zoom: async () => {
          if (cancel) controller.abort();
          throw new Error('Missing pack');
        },
      },
      width: 300,
      height: 400,
      canvas: { width: 300, height: 400 },
    } as unknown as import('./pdf').Sheet;
    vi.stubGlobal('document', { createElement: () => ({}) });
    const surface = {
      width: 300,
      height: 400,
      clientWidth: 300,
      clientHeight: 400,
    } as HTMLCanvasElement;
    sharpen(surface, [sheet], { zoom: 2, x: 0, y: 0 }, controller.signal, draw);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pdfPage).toHaveBeenCalledTimes(cancel ? 0 : 1);
    expect(draw).toHaveBeenCalledTimes(cancel ? 0 : 1);
  },
);
