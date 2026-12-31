/** One JPEG with every page of a short issue, so the reader has something to show mid-turn. */
import { TURN_HEIGHT, TURN_WIDTH, turnSheetSize, turnSlot } from '../core/turn-sheet';
import { openLocalPdf, rasterize } from './reader/pdf';

/** Pages are drawn at twice their size on the sheet, then reduced, to keep small type smooth. */
const DENSITY = 2;
const QUALITY = 0.8;

/** Null when the issue is outside the sheet's page limits. Rejects if stopped or unreadable. */
export async function createTurnSheet(
  file: File,
  signal: AbortSignal = new AbortController().signal,
): Promise<Blob | null> {
  const task = openLocalPdf(file);
  const canvas = document.createElement('canvas');
  try {
    const doc = await task.promise;
    const size = turnSheetSize(doc.numPages);
    if (!size) return null;
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return null;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size.width, size.height);
    context.imageSmoothingQuality = 'high';

    for (let number = 1; number <= doc.numPages; number++) {
      const cell = { width: TURN_WIDTH, height: TURN_HEIGHT };
      const [sheet] = await rasterize(doc, [number], cell, DENSITY, signal);
      const slot = turnSlot(number, sheet.page.getViewport({ scale: 1 }));
      // The page fills its whole bitmap, which is up to a pixel larger than the fitted size.
      context.drawImage(sheet.canvas, slot.x, slot.y, slot.width, slot.height);
      sheet.canvas.width = sheet.canvas.height = 0;
      sheet.page.cleanup();
    }
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}
