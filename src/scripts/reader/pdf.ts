import {
  GlobalWorkerOptions,
  getDocument,
  PDFDataRangeTransport,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PageImageBox } from '../../core/page-images';
import { fitPages, type PageBox } from '../../core/reader';
import { type Detail, renderTask } from './detail';
import { drawPageImage, type ImagePage, imageDocument } from './page-images';

GlobalWorkerOptions.workerSrc = worker;

const pdfOptions = {
  // The browser clips strokes in some embedded variable-font subsets (Urugyas, p. 2).
  // Draw the embedded outlines directly for fitted pages, zoom crops and previews.
  disableFontFace: true,
  disableStream: true,
  disableAutoFetch: true,
  rangeChunkSize: 512 * 1024,
  cMapUrl: '/pdfjs/cmaps/',
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
  useWorkerFetch: true,
  canvasMaxAreaInBytes: 32 * 1024 * 1024,
};

export function openPdf(url: string, compact = false, boxes?: PageImageBox[]) {
  // Small reads avoid pulling half a megabyte for each scattered font or index.
  // PDF.js still combines contiguous chunks and handles servers without byte ranges.
  const rangeChunkSize = compact ? 128 * 1024 : pdfOptions.rangeChunkSize;
  const open = () => getDocument({ ...pdfOptions, url, rangeChunkSize });
  return boxes ? imageDocument(url, boxes, open) : open();
}

export interface Sheet extends PageBox {
  canvas: HTMLCanvasElement;
  number: number;
  page: PDFPageProxy | ImagePage;
  detail?: Detail;
  preview?: boolean;
}

export async function rasterize(
  doc: Pick<PDFDocumentProxy, 'numPages'> & { getPage(n: number): Promise<Sheet['page']> },
  numbers: number[],
  area: PageBox,
  density: number,
  signal: AbortSignal,
) {
  const pages = await Promise.all(numbers.map((n) => doc.getPage(n)));
  signal.throwIfAborted();
  const boxes = pages.map((page) => page.getViewport({ scale: 1 }));
  const fitted = fitPages(boxes, area);
  const results = await Promise.allSettled(
    pages.map(async (page, index): Promise<Sheet> => {
      const { width, height } = fitted[index];
      // Limit both area and the long edge for phones and unusually large foldouts.
      const ratio = Math.min(
        density,
        Math.sqrt(5_000_000 / (width * height)),
        8192 / Math.max(width, height),
      );
      const scale = (width * ratio) / boxes[index].width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      // Stretch by under a pixel to fill the rounded-up bitmap, or its last column and row
      // stay partly white and show as a light line at the binding.
      const transform = [
        canvas.width / viewport.width,
        0,
        0,
        canvas.height / viewport.height,
        0,
        0,
      ];
      try {
        if ('imageUrl' in page) {
          try {
            await drawPageImage(page.imageUrl, canvas, signal);
            return { canvas, width, height, number: page.pageNumber, page };
          } catch {
            signal.throwIfAborted();
          }
        }
        const source = 'pdfPage' in page ? await page.pdfPage() : page;
        signal.throwIfAborted();
        await renderTask(
          source.render({ canvas, viewport: source.getViewport({ scale }), transform }),
          signal,
        );
        return { canvas, width, height, number: page.pageNumber, page };
      } catch (error) {
        canvas.width = canvas.height = 0;
        throw error;
      }
    }),
  );
  const sheets = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) {
    // A failed half-spread has no cache owner to release its sibling.
    for (const page of pages) page.cleanup();
    for (const { canvas } of sheets) canvas.width = canvas.height = 0;
    throw failure.reason;
  }
  return sheets;
}

/** Read an upload in slices for validation and contact-sheet rendering. */
export function openLocalPdf(file: File) {
  class LocalFile extends PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number) {
      void file
        .slice(begin, end)
        .arrayBuffer()
        .then(
          (bytes) => this.onDataRange(begin, new Uint8Array(bytes)),
          () => this.onDataRange(begin, null),
        );
    }
  }
  return getDocument({ ...pdfOptions, range: new LocalFile(file.size, null) });
}

export async function inspectPdf(file: File) {
  const task = openLocalPdf(file);
  try {
    const doc = await task.promise;
    if (doc.numPages > 2000) throw new Error('Too many pages');
    return doc.numPages;
  } finally {
    await task.destroy();
  }
}
