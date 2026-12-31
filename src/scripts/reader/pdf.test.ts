import type { PDFDocumentProxy } from 'pdfjs-dist';
import { afterEach, expect, it, vi } from 'vitest';
import { inspectPdf, openLocalPdf, openPdf, rasterize } from './pdf';

const open = vi.hoisted(() => vi.fn());
vi.mock('pdfjs-dist', () => ({
  getDocument: open,
  GlobalWorkerOptions: {},
  PDFDataRangeTransport: class {
    onDataRange = vi.fn();
  },
}));

afterEach(() => vi.unstubAllGlobals());

it('uses the reader PDF assets and slices local uploads on demand for both consumers', async () => {
  const task = { promise: Promise.resolve({ numPages: 4 }), destroy: vi.fn() };
  open.mockReturnValue(task);
  const file = new File([new Uint8Array([1, 2, 3, 4])], 'sample.pdf');
  const slice = vi.spyOn(file, 'slice');
  const wholeFile = vi.spyOn(file, 'arrayBuffer');
  openPdf('/media/sample.pdf');
  expect(openLocalPdf(file)).toBe(task);
  expect(await inspectPdf(file)).toBe(4);
  expect(task.destroy).toHaveBeenCalledOnce();
  const { url, ...options } = open.mock.calls[0][0];
  expect(url).toBe('/media/sample.pdf');
  for (const [local] of open.mock.calls.slice(1)) {
    expect(local).toMatchObject(options);
    local.range.requestDataRange(1, 3);
    await vi.waitFor(() =>
      expect(local.range.onDataRange).toHaveBeenCalledWith(1, new Uint8Array([2, 3])),
    );
  }
  expect(slice).toHaveBeenCalledTimes(2);
  expect(wholeFile).not.toHaveBeenCalled();
});

it('draws embedded letter outlines in desktop, phone and upload renders', () => {
  openPdf('/media/issue.pdf');
  openPdf('/media/issue.pdf', true);
  openLocalPdf(new File(['sample'], 'issue.pdf'));
  for (const [options] of open.mock.calls.slice(-3)) {
    expect(options.disableFontFace).toBe(true);
  }
});

it('requests smaller PDF ranges on phones without disabling full-response fallback', () => {
  openPdf('/media/issue.pdf', true);
  expect(open.mock.lastCall?.[0]).toMatchObject({
    url: '/media/issue.pdf',
    rangeChunkSize: 128 * 1024,
    disableStream: true,
    disableAutoFetch: true,
  });
  openPdf('/media/issue.pdf');
  expect(open.mock.lastCall?.[0].rangeChunkSize).toBe(512 * 1024);
});

it.each([
  { name: 'fractional', box: { width: 595.28, height: 841.89 }, bitmap: [896, 1266], exact: false },
  { name: 'whole-pixel', box: { width: 422, height: 844 }, bitmap: [633, 1266], exact: true },
])('draws a $name page to every edge of its bitmap', async ({ box, bitmap, exact }) => {
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0 }) });
  const render = vi.fn((_options: { viewport: typeof box; transform: number[] }) => ({
    promise: Promise.resolve(),
    cancel() {},
  }));
  const page = {
    pageNumber: 10,
    getViewport: ({ scale }: { scale: number }) => ({
      width: box.width * scale,
      height: box.height * scale,
    }),
    render,
  };
  const doc = { getPage: async () => page } as unknown as PDFDocumentProxy;
  const area = { width: 2000, height: 844 };
  const [sheet] = await rasterize(doc, [10], area, 1.5, new AbortController().signal);

  expect([sheet.canvas.width, sheet.canvas.height]).toEqual(bitmap);
  const { viewport, transform } = render.mock.calls[0][0];
  const [scaleX, skewY, skewX, scaleY, left, top] = transform;
  expect(viewport.width * scaleX).toBeCloseTo(sheet.canvas.width, 6);
  expect(viewport.height * scaleY).toBeCloseTo(sheet.canvas.height, 6);
  expect([skewY, skewX, left, top]).toEqual([0, 0, 0, 0]);
  expect(scaleX === 1 && scaleY === 1).toBe(exact);
  // The page keeps its fitted size on screen; only its bitmap is rounded up.
  expect(sheet.height).toBeCloseTo(844, 6);
  expect(sheet.width).toBeCloseTo((844 * box.width) / box.height, 6);
});
