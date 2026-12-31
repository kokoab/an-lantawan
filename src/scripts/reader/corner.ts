import { paint, type Turn, type View } from './paint';
import type { Sheet } from './pdf';

// CSS pixels, measured on Heyzine: the folded length of each edge, and the hover area.
const FOLD = 30;
const ACROSS = 60;
const DOWN = 150;
// Page sizes are fractional, so allow for rounding at the paper's edge.
const ROUNDING = 0.5;
export const CORNER_TIME = 400;

/** The free paper edge that turns in this direction, measured from the canvas centre. */
function edge(pages: Sheet[], direction: number) {
  const sheet = direction > 0 ? pages[pages.length - 1] : pages[0];
  return { sheet, x: pages.reduce((sum, page) => sum + page.width, 0) / 2, y: sheet.height / 2 };
}

/** Find the outer corner near a point given from the canvas centre, at fitted zoom. */
export function cornerAt(pages: Sheet[], x: number, y: number) {
  const direction = x < 0 ? -1 : 1;
  const free = edge(pages, direction);
  const across = free.x - Math.abs(x);
  const down = free.y - Math.abs(y);
  // Small pages keep a resting area between their corners.
  if (across > Math.min(ACROSS, free.sheet.width / 4)) return;
  if (down > Math.min(DOWN, free.sheet.height / 4)) return;
  if (across < -ROUNDING || down < -ROUNDING) return;
  return { direction, corner: y < 0 ? -1 : 1, across, down };
}

/** A fully lifted corner, folded at 45 degrees. */
export function cornerPose(pages: Sheet[], direction: number) {
  const { width } = edge(pages, direction).sheet;
  const lift = Math.min(FOLD, width * 0.12);
  return { progress: lift / (2 * width), lift };
}

/** Paint one lifted corner over a resting spread. The clip keeps the rest of the book still. */
export function paintCorner(
  surface: HTMLCanvasElement,
  pages: Sheet[],
  view: View,
  count: number,
  turn: Turn,
) {
  const ctx = surface.getContext('2d');
  if (!ctx) return;
  const { direction, corner, lift } = turn;
  const { x, y } = edge(pages, direction);
  const sx = surface.width / surface.clientWidth;
  const sy = surface.height / surface.clientHeight;
  const left = surface.width / 2 + direction * x * sx;
  const top = surface.height / 2 + corner * y * sy;
  // Next to a cover there is no page underneath, so its shadow has to follow the fold.
  const bare = turn.next.length === 1 && !turn.single;
  const inside = cornerPose(pages, direction).lift * (bare ? 2.2 : 1.6);
  const outside = bare ? 40 : 0;
  // Whole pixels, so the clip leaves no seam.
  const span = (at: number, side: number, scale: number) => {
    const a = at + side * outside * scale;
    const b = at - side * inside * scale;
    const start = Math.floor(Math.min(a, b));
    return [start, Math.ceil(Math.max(a, b)) - start];
  };
  const [clipX, clipWidth] = span(left, direction, sx);
  const [clipY, clipHeight] = span(top, corner, sy);
  ctx.save();
  ctx.resetTransform();
  ctx.beginPath();
  ctx.rect(clipX, clipY, clipWidth, clipHeight);
  ctx.clip();
  paint(surface, pages, view, count, turn);
  if (bare) {
    // From the corner, X and Y run inwards along the paper edges.
    ctx.setTransform(-direction * sx, 0, 0, -corner * sy, left, top);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.38)';
    ctx.shadowBlur = 17;
    ctx.shadowOffsetY = 7;
    const cut = lift * 1.3;
    const far = inside + 80;
    ctx.beginPath();
    for (const [px, py] of [
      [cut, 0],
      [far, 0],
      [far, far],
      [0, far],
      [0, cut],
    ])
      ctx.lineTo(px, py);
    ctx.fill();
  }
  ctx.restore();
}
