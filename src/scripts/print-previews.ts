import { PAGE_EDGE } from '../core/page-images';
import type { PageBox } from '../core/reader';
import { TURN_LIMIT, turnSheetSize, turnSlot } from '../core/turn-sheet';
import { openLocalPdf, rasterize } from './reader/pdf';

export interface PrintPreviews {
  sheet: Blob | null;
  pages: (PageBox & { image: Blob })[];
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Render each page once. Keep only compressed images and the small page-turn grid. */
export async function createPrintPreviews(
  file: File,
  signal: AbortSignal,
  progress: (n: number) => void = () => {},
): Promise<PrintPreviews | null> {
  const task = openLocalPdf(file);
  const canvas = document.createElement('canvas');
  try {
    const doc = await task.promise;
    if (doc.numPages > TURN_LIMIT) return null;
    const size = turnSheetSize(doc.numPages);
    const context = size && canvas.getContext('2d', { alpha: false });
    if (size && context) {
      canvas.width = size.width;
      canvas.height = size.height;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size.width, size.height);
      context.imageSmoothingQuality = 'high';
    }
    const pages: PrintPreviews['pages'] = [];
    let nativeWebp = true;
    for (let n = 1; n <= doc.numPages; n++) {
      signal.throwIfAborted();
      const [sheet] = await rasterize(doc, [n], { width: PAGE_EDGE, height: PAGE_EDGE }, 1, signal);
      try {
        const { width, height } = sheet.page.getViewport({ scale: 1 });
        const slot = turnSlot(n, { width, height });
        context?.drawImage(sheet.canvas, slot.x, slot.y, slot.width, slot.height);
        signal.throwIfAborted();
        let image = nativeWebp ? await encode(sheet.canvas, 'image/webp', 0.9) : null;
        // Safari may return PNG for WebP. Send a high-quality JPEG for server conversion.
        if (image?.type !== 'image/webp') {
          nativeWebp = false;
          image = await encode(sheet.canvas, 'image/jpeg', 0.97);
        }
        if (!image?.size) throw new Error('Page encoding failed');
        pages.push({ image, width, height });
        progress(n);
      } finally {
        sheet.canvas.width = sheet.canvas.height = 0;
        sheet.page.cleanup();
      }
    }
    return { pages, sheet: context ? await encode(canvas, 'image/jpeg', 0.8) : null };
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}
