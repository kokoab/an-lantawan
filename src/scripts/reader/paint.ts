import { paperTransform } from './detail';
import { turnCurl } from './fold';
import { flatImage, leaf, shadeBinding } from './leaf';
import type { Sheet } from './pdf';

type Context = CanvasRenderingContext2D;
type Bind = (offset: number) => void;
const spreadShade = (side: number) => (side < 0 ? 0.2 : 0.15);
function coverShade(page: Sheet, count: number) {
  if (count === 1) return 0;
  if (page.number === 1) return 0.15;
  return page.number === count ? 0.19 : 0;
}

const total = (pages: Sheet[]) => pages.reduce((width, p) => width + p.width, 0);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Depth is bounded for long documents and disappears on a single-page issue. */
function depth(page: Sheet, side: number, count: number) {
  const hidden = side > 0 ? count - page.number : page.number - 1;
  return (hidden / Math.max(1, count - 1)) * Math.min(count - 1, 12, page.width * 0.024);
}

// Fade only the parts of a larger foldout that would otherwise pop into view
// as the turn begins or ends. Matching pages remain opaque all the way through.
function visibility(base: Sheet, cover: Sheet, progress: number) {
  return base.width > cover.width + 0.5 || base.height > cover.height + 0.5
    ? ease(progress * 8)
    : 1;
}

/** From the binding outwards, lay down the block of paper and its staggered edges. */
function stack(ctx: Context, page: Sheet, side: number, depth: number, opposite = 0) {
  const { width, height } = page;
  ctx.save();
  ctx.scale(side, 1);
  ctx.translate(0, -height / 2);
  ctx.shadowColor = 'rgba(0,0,0,.38)';
  ctx.shadowBlur = 17;
  ctx.shadowOffsetY = 7;
  ctx.fillStyle = '#282625';
  ctx.fillRect(-opposite, 0, width + depth + opposite, height);
  ctx.shadowColor = 'transparent';
  edges(ctx, page, depth);
  if (opposite) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    edges(ctx, page, opposite);
  }
  ctx.restore();
}

function edges(ctx: Context, { width, height }: Sheet, depth: number) {
  for (let i = depth; i > 0; i -= 1.85) {
    ctx.fillStyle = '#aaa9a6';
    ctx.fillRect(width - 1, i * 0.52, i + 1, height - i * 0.8);
    ctx.fillStyle = '#f0efec';
    ctx.fillRect(width - 1, i * 0.52 + 0.6, i + 0.22, height - i * 0.8 - 1.2);
  }
}

function pageImage(ctx: Context, page: Sheet, side: number, gutter: number) {
  const { width, height } = page;
  const left = side > 0 ? 0 : -width;
  flatImage(ctx, page.canvas, left, -height / 2, width, height);
  const detail = page.detail;
  if (detail) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, -height / 2, width, height);
    ctx.clip();
    ctx.drawImage(
      detail.canvas,
      left + detail.x,
      detail.y - height / 2,
      detail.width,
      detail.height,
    );
    ctx.restore();
  }
  if (!gutter) return;
  ctx.save();
  ctx.scale(side, 1);
  shadeBinding(ctx, width, height, spreadShade(side) * gutter);
  ctx.restore();
}

function flat(
  ctx: Context,
  bind: Bind,
  pages: Sheet[],
  count: number,
  x = 0,
  opacity = 1,
  lifting?: Sheet,
) {
  if (!pages.length) return;
  ctx.save();
  ctx.globalAlpha = opacity;
  const [first, second] = pages;
  if (second) {
    bind(x + (first.width - second.width) / 2);
    stack(ctx, first, -1, depth(first, -1, count));
    stack(ctx, second, 1, depth(second, 1, count));
    pageImage(ctx, first, -1, lifting === first ? 0 : 1);
    pageImage(ctx, second, 1, lifting === second ? 0 : 1);
  } else {
    ctx.translate(x - first.width / 2, 0);
    stack(ctx, first, 1, depth(first, 1, count), depth(first, -1, count));
    pageImage(ctx, first, 1, 0);
    if (!lifting) {
      if (first.number === count) {
        ctx.translate(first.width, 0);
        ctx.scale(-1, 1);
      }
      shadeBinding(ctx, first.width, first.height, coverShade(first, count));
    }
  }
  ctx.restore();
}

function flip(ctx: Context, bind: Bind, from: Sheet[], count: number, turn: Turn) {
  const { next: to, direction, progress: t, single, corner } = turn;
  const front = direction === 1 ? from[from.length - 1] : from[0];
  const shape = turnCurl(front, turn, ctx.canvas.clientHeight);
  const origin = direction * (total(from) / 2 - front.width);
  const frontShade = from.length > 1 ? spreadShade(direction) : coverShade(front, count);
  if (!to.length) {
    flat(ctx, bind, from, count, 0, 1, front);
    ctx.save();
    if (from.length > 1) bind(origin);
    else ctx.translate(origin, 0);
    leaf(ctx, front, undefined, direction, corner, shape, frontShade, 0);
    ctx.restore();
    return;
  }
  const back = direction === 1 ? to[0] : to[to.length - 1];
  const stationary = from.find((p) => p !== front);
  const revealed = to.find((p) => p !== back);
  const end = direction * (back.width - total(to) / 2);
  ctx.save();
  if (single) {
    flat(ctx, bind, to, count, 0, visibility(back, front, t));
    ctx.translate(origin, 0);
    // The verso exits the viewport rather than covering the newly revealed page.
    ctx.globalAlpha = 1 - ease((shape.progress - 0.62) / 0.38);
  } else {
    // Keep the binding still under the hand. Recenter a dragged cover on release.
    const shift =
      turn.settle ?? (!revealed ? ease((t - 0.5) * 2) : !stationary ? ease(t * 1.8) : ease(t));
    if (!stationary && shift === 0) ctx.translate(origin, 0);
    else bind(mix(origin, end, shift));
    const open = (stationary ? 1 : ease(t * 4)) * (revealed ? 1 : ease((1 - t) * 4));
    if (revealed) {
      ctx.globalAlpha = visibility(revealed, front, t);
      stack(
        ctx,
        revealed,
        direction,
        mix(depth(front, direction, count), depth(revealed, direction, count), t),
      );
    }
    if (stationary) {
      ctx.globalAlpha = visibility(stationary, back, 1 - t);
      stack(
        ctx,
        stationary,
        -direction,
        mix(depth(stationary, -direction, count), depth(back, -direction, count), t),
      );
    }
    if (revealed) {
      ctx.globalAlpha = visibility(revealed, front, t);
      pageImage(ctx, revealed, direction, open);
    }
    if (stationary) {
      ctx.globalAlpha = visibility(stationary, back, 1 - t);
      pageImage(ctx, stationary, -direction, open);
    }
    ctx.globalAlpha = 1;
  }
  leaf(
    ctx,
    front,
    single ? undefined : back,
    direction,
    corner,
    shape,
    frontShade,
    revealed ? spreadShade(-direction) * ease((t - 0.65) / 0.35) : coverShade(back, count),
  );
  ctx.restore();
}

export interface View {
  zoom: number;
  x: number;
  y: number;
}
export interface Turn {
  next: Sheet[];
  direction: number;
  progress: number;
  effect: string;
  single: boolean;
  corner: number;
  lift: number;
  settle?: number;
  freeDrag?: boolean;
  release?: { progress: number; lift: number; visibleLift: number };
}

export function paint(
  surface: HTMLCanvasElement,
  pages: Sheet[],
  view: View,
  count: number,
  turn?: Turn,
) {
  const ctx = surface.getContext('2d');
  if (!ctx || !surface.clientWidth || !surface.clientHeight) return;
  ctx.resetTransform();
  ctx.clearRect(0, 0, surface.width, surface.height);
  const width = total(pages);
  const height = Math.max(...pages.map((p) => p.height));
  const bound = (value: number, size: number, available: number) => {
    // Let the fitted margins move with the paper. Locking a narrow page to
    // the centre until it fills the viewport makes the pinch anchor drift.
    const limit = Math.max(0, (size * view.zoom - Math.min(size, available - 24)) / 2);
    return Math.min(limit, Math.max(-limit, value));
  };
  view.x = bound(view.x, width, surface.clientWidth);
  view.y = bound(view.y, height, surface.clientHeight);
  const { sx, sy, cx, cy, binding } = paperTransform(surface, view);
  ctx.setTransform(sx, 0, 0, sy, cx, cy);
  const bind = (offset: number) => ctx.setTransform(sx, 0, 0, sy, binding(offset), cy);
  if (!turn || turn.progress === 0) return flat(ctx, bind, pages, count);
  const { next, progress: t, direction, effect } = turn;
  if (t === 1) return flat(ctx, bind, next, count);
  if (effect === 'flip') return flip(ctx, bind, pages, count, turn);
  const shift = effect === 'slide' ? direction * surface.clientWidth : 0;
  flat(ctx, bind, pages, count, -t * shift, 1 - t);
  flat(ctx, bind, next, count, (1 - t) * shift, t);
}
