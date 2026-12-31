import type { RenderTask } from 'pdfjs-dist';
import type { View } from './paint';
import type { Sheet } from './pdf';

export async function renderTask(task: RenderTask, signal: AbortSignal) {
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel);
  try {
    await task.promise;
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export interface Detail {
  fromTiles?: boolean;
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function clearDetail(sheet: Sheet) {
  if (!sheet.detail) return;
  sheet.detail.canvas.width = sheet.detail.canvas.height = 0;
  sheet.detail = undefined;
}

// Round only the shared edge, after pan, zoom and the actual backing-store scale.
// Both the fitted paper and the detail crops must use the same physical pixel.
export function paperTransform(surface: HTMLCanvasElement, view: View) {
  const dx = surface.width / surface.clientWidth;
  const dy = surface.height / surface.clientHeight;
  const sx = dx * view.zoom;
  const sy = dy * view.zoom;
  const cx = surface.width / 2 + view.x * dx;
  const cy = surface.height / 2 + view.y * dy;
  return { sx, sy, cx, cy, binding: (offset: number) => Math.round(cx + offset * sx) };
}

// Use the same centred spread and individual page heights as flat(). The two
// crops together cover at most the output surface, regardless of zoom.
export function sharpen(
  surface: HTMLCanvasElement,
  sheets: Sheet[],
  view: View,
  signal: AbortSignal,
  draw: () => void,
) {
  const { sx, sy, cx, cy, binding } = paperTransform(surface, view);
  const [first, second] = sheets;
  const spine = second ? binding((first.width - second.width) / 2) : 0;
  for (const sheet of sheets) {
    const left = second
      ? sheet === first
        ? spine - first.width * sx
        : spine
      : cx - (sheet.width * sx) / 2;
    const top = cy - (sheet.height * sy) / 2;
    const right = second && sheet === first ? spine : left + sheet.width * sx;
    const bottom = top + sheet.height * sy;
    // Align the bitmap to output pixels. Keep fractional PDF offsets so the
    // content stays fixed inside the page clip, even at fractional outer edges.
    const ox = Math.floor(Math.max(0, left));
    const oy = Math.floor(Math.max(0, top));
    const x = ox - left;
    const y = oy - top;
    const w = Math.min(right, surface.width) - ox;
    const h = Math.min(bottom, surface.height) - oy;
    if (
      w <= 0 ||
      h <= 0 ||
      (sheet.canvas.width >= sheet.width * sx && sheet.canvas.height >= sheet.height * sy)
    ) {
      clearDetail(sheet);
      continue;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w);
    canvas.height = Math.ceil(h);
    const region = {
      canvas,
      x: x / sx,
      y: y / sy,
      width: canvas.width / sx,
      height: canvas.height / sy,
    };
    void renderCrop(sheet, region, [sx, 0, 0, sy, -x, -y], signal, draw);
  }
}

async function renderCrop(
  sheet: Sheet,
  region: Detail,
  transform: number[],
  signal: AbortSignal,
  draw: () => void,
) {
  const { canvas } = region;
  const show = () => {
    if (signal.aborted) return;
    if (sheet.detail !== region) {
      clearDetail(sheet);
      sheet.detail = region;
    }
    draw();
  };
  if ('zoom' in sheet.page && sheet.page.zoom) {
    // Show completed tiles over the fitted page, keeping the blank parts transparent.
    // Combine simultaneous completions and never repaint a superseded crop.
    let frame = 0;
    const progress = () => {
      if (frame || signal.aborted) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        show();
      });
    };
    try {
      await sheet.page.zoom(
        canvas,
        sheet.width * transform[0],
        sheet.height * transform[3],
        transform[4],
        transform[5],
        signal,
        progress,
      );
      region.fromTiles = true;
      show();
      return;
    } catch {
      // A missing pack can fall back to PDF. Cancelled pans must not start a PDF download.
      if (sheet.detail === region && !signal.aborted) sheet.detail = undefined;
    } finally {
      if (frame) cancelAnimationFrame(frame);
      if (signal.aborted && sheet.detail !== region) canvas.width = canvas.height = 0;
    }
    if (signal.aborted) return;
  }
  try {
    const page = 'pdfPage' in sheet.page ? await sheet.page.pdfPage() : sheet.page;
    signal.throwIfAborted();
    const viewport = page.getViewport({
      scale: sheet.width / page.getViewport({ scale: 1 }).width,
    });
    await renderTask(page.render({ canvas, viewport, transform }), signal);
    show();
  } catch {
    // A failed or cancelled refinement must leave the fitted page usable.
    canvas.width = canvas.height = 0;
  }
}
