import type { PDFPageProxy } from 'pdfjs-dist';
import { fitPages, type PageBox } from '../../core/reader';
import {
  TURN_COLUMNS,
  TURN_WIDTH,
  turnSheetKey,
  turnSheetSize,
  turnSlot,
} from '../../core/turn-sheet';
import type { Sheet } from './pdf';

export type TurnSheet = HTMLImageElement | ImageBitmap;

export function releaseTurnSheet(image?: TurnSheet) {
  if (image && 'close' in image) image.close();
}

export async function loadTurnSheet(url: string, count: number, compact = false) {
  const size = turnSheetSize(count);
  if (!size || url.startsWith('blob:') || typeof Image === 'undefined') return;
  try {
    // Each row costs 3 MiB at full size. Above three rows keep a half-size
    // bitmap on phones, so even 48 pages retain at most 9 MiB of RGBA.
    if (compact && count > 12) {
      if (typeof createImageBitmap === 'undefined') return;
      const response = await fetch(turnSheetKey(url));
      if (!response.ok) return;
      // Uploads have a fixed width. Leave height automatic to detect stale row counts.
      const bitmap = await createImageBitmap(await response.blob(), {
        resizeWidth: size.width / 2,
        resizeQuality: 'high',
      });
      if (bitmap.width === size.width / 2 && bitmap.height === size.height / 2) return bitmap;
      bitmap.close();
      return;
    }
    const image = new Image();
    image.src = turnSheetKey(url);
    await image.decode();
    if (image.naturalWidth === size.width && image.naturalHeight === size.height) return image;
  } catch {
    // Older issues and local uploads may have only a PDF.
  }
}

export function turnPreview(image: TurnSheet, pages: PDFPageProxy[], area: PageBox): Sheet[] {
  const scale = 'naturalWidth' in image ? 1 : image.width / (TURN_COLUMNS * TURN_WIDTH);
  const boxes = pages.map((page) => page.getViewport({ scale: 1 }));
  const fitted = fitPages(boxes, area);
  return pages.map((page, i) => {
    const number = page.pageNumber;
    const { x, y, width, height } = turnSlot(number, boxes[i]);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No preview canvas available.');
    ctx.drawImage(
      image,
      x * scale,
      y * scale,
      width * scale,
      height * scale,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return { ...fitted[i], canvas, number, page, preview: true };
  });
}
