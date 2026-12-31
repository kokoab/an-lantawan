import type { turnCurl } from './fold';
import type { Sheet } from './pdf';

type Context = CanvasRenderingContext2D;
type Point = { x: number; y: number };

/** Slice the page perimeter at a given distance from the fold. */
function cut(points: Point[], x: number, right: boolean) {
  const result: Point[] = [];
  let a = points[points.length - 1];
  for (const b of points) {
    if (a.x < x !== b.x < x) result.push({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) });
    if (right ? b.x >= x : b.x <= x) result.push(b);
    a = b;
  }
  return result;
}

function outline(points: Point[]) {
  const path = new Path2D();
  for (const p of points) path.lineTo(p.x, p.y);
  path.closePath();
  return path;
}

/** Keep the same two physical edges at rest and on the flat part of a turn.
 * Rounding the extent alone leaves the far edge on a fractional pixel. */
export function flatImage(
  ctx: Context,
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const { a, d, e, f } = ctx.getTransform();
  const left = Math.round(e + a * x);
  const top = Math.round(f + d * y);
  const right = Math.round(e + a * (x + w));
  const bottom = Math.round(f + d * (y + h));
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(canvas, left, top, right - left, bottom - top);
  ctx.restore();
}

/** The turning leaf is mirrored into this one coordinate system for all four corners.
 * Local X crosses the bend, Y runs down it. The flat reverse is a reflection, with
 * only the last quarter-cylinder at its edge requiring multiple texture samples. */
export function leaf(
  ctx: Context,
  front: Sheet,
  back: Sheet | undefined,
  direction: number,
  corner: number,
  shape: ReturnType<typeof turnCurl>,
  frontShade: number,
  reverseShade: number,
) {
  const { width, height, nx, ny, crease, radius, tilt } = shape;
  const half = height / 2;
  const arc = (Math.PI / 2) * radius;
  const rim = radius - arc;
  const point = (x: number, y: number) => ({ x: x * nx + y * ny - crease, y: y * nx - x * ny });
  const page = [point(0, -half), point(width, -half), point(width, half), point(0, half)];
  ctx.save();
  ctx.scale(direction, corner);
  const flat = ctx.getTransform();
  ctx.transform(nx, ny, -ny, nx, crease * nx, crease * ny);

  function texture(reverse: boolean, scale: number, offset: number) {
    ctx.save();
    if (!reverse && scale === 1) ctx.setTransform(flat);
    else {
      ctx.translate(offset, 0);
      ctx.scale(scale, 1);
      ctx.translate(-crease, 0);
      ctx.transform(nx, -ny, ny, nx, 0, 0);
    }
    const sheet = reverse && back ? back : front;
    // A foldout can have two different aspect ratios. Keep the artwork proportional
    // while the paper changes size, registering it against the free edge.
    const fit = Math.min(width / sheet.width, height / sheet.height);
    const w = sheet.width * fit;
    const h = sheet.height * fit;
    if (w < width - 0.01 || h < height - 0.01) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, -half, width, height);
    }
    ctx.translate(width - w / 2, 0);
    ctx.scale(reverse && back ? -direction : direction, corner);
    // In one-page mode the next page lies underneath the turning sheet.
    if (reverse && !back) ctx.globalAlpha *= 0.16;
    if (!reverse && scale === 1) flatImage(ctx, sheet.canvas, -w / 2, -h / 2, w, h);
    else ctx.drawImage(sheet.canvas, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  // Both halves meet at the same silhouette. Subdivide the perimeter at the
  // texture boundaries, including the ends of the cylindrical section.
  const pixels = Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
  const steps = Math.max(2, Math.min(16, Math.ceil(Math.sqrt(radius * pixels * 3))));
  const step = arc / steps;
  const bend = (i: number) => radius * Math.cos(((i / steps) * Math.PI) / 2) - arc;

  const extent = width + height;

  function surface(reverse: boolean) {
    const points = cut(page, 0, reverse);
    const edge: Point[] = [];
    let a = points[points.length - 1];
    for (const b of points) {
      const start = Math.abs(a.x);
      const end = Math.abs(b.x);
      for (let j = 1; j <= steps; j++) {
        const i = start < end ? j : steps + 1 - j;
        const x = step * i;
        if (x > Math.min(start, end) && x < Math.max(start, end)) {
          const y = a.y + ((b.y - a.y) * (x - start)) / (end - start);
          edge.push({ x: bend(i), y });
        }
      }
      let x = -end;
      if (end < arc) {
        const i = Math.floor(end / step);
        x = bend(i) + (bend(i + 1) - bend(i)) * (end / step - i);
      }
      edge.push({ x, y: b.y });
      a = b;
    }
    return outline(edge);
  }

  function print(reverse: boolean) {
    const sign = reverse ? -1 : 1;
    // Opaque strips overlap by a device pixel. The translucent print on
    // the back of a single page must be sampled just once.
    const bleed = reverse && !back ? 0 : 0.5 / pixels;
    if (reverse) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-extent, -extent, extent - arc + bleed, 2 * extent);
      ctx.clip();
      texture(true, -1, 0);
      ctx.restore();
    }
    for (let i = steps; i > 0; i--) {
      const x = bend(i);
      const span = bend(i - 1) - x;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - bleed, -extent, span + 2 * bleed, 2 * extent);
      ctx.clip();
      texture(reverse, (sign * span) / step, x + span * i);
      ctx.restore();
    }
  }

  // Only cut the flat texture at the tangent. Clipping the outer rectangle
  // again would antialias its boundary on top of the page underneath.
  ctx.save();
  ctx.beginPath();
  ctx.rect(-extent, -extent, extent - arc + 0.5 / pixels, 2 * extent);
  ctx.clip();
  texture(false, 1, 0);
  if (frontShade) {
    ctx.setTransform(flat);
    shadeBinding(ctx, width, height, frontShade);
  }
  ctx.restore();

  ctx.save();
  ctx.clip(surface(false));
  print(false);
  ctx.restore();

  if (tilt) {
    ctx.translate(rim, 0);
    ctx.transform(1 - ny * tilt, -nx * tilt, 0, 1, 0, 0);
    ctx.translate(-rim, 0);
  }
  const flap = surface(true);
  const rise = radius * pixels;
  ctx.save();
  // Cast only the shadows. An opaque fill beneath the clipped artwork
  // otherwise bleeds through its antialiased edge as a white or black thread.
  const { a, b, c, d, e, f } = ctx.getTransform();
  const offset = ctx.canvas.width + (width + height) * pixels * 2;
  ctx.setTransform(a, b, c, d, e - offset, f);
  ctx.shadowOffsetX = offset;
  ctx.fillStyle = '#000';
  ctx.shadowColor = 'rgba(0,0,0,.32)';
  ctx.shadowBlur = rise * 0.94;
  ctx.shadowOffsetY = rise * 0.2;
  ctx.fill(flap);
  ctx.shadowColor = 'rgba(0,0,0,.25)';
  ctx.shadowBlur = rise * 0.17;
  ctx.shadowOffsetY = rise * 0.06;
  ctx.fill(flap);
  ctx.restore();

  if (!back) {
    ctx.fillStyle = '#fff';
    ctx.fill(flap);
    ctx.fill(flap);
  }
  ctx.clip(flap);
  print(true);

  // Keep the full reflection through mid-turn. As the sheet flattens, let
  // the binding take over without dimming the print or the cast shadow.
  const remaining = Math.min(1, (1 - shape.progress) / 0.4);
  ctx.save();
  ctx.globalAlpha *= remaining * remaining * (3 - 2 * remaining);
  const light = ctx.createLinearGradient(-arc * 2.4, 0, rim, 0);
  light.addColorStop(0, 'rgba(0,0,0,0)');
  light.addColorStop(0.57, 'rgba(0,0,0,.16)');
  light.addColorStop(0.9, 'rgba(255,255,255,.17)');
  light.addColorStop(1, 'rgba(0,0,0,.18)');
  ctx.fillStyle = light;
  ctx.fill(flap);
  ctx.restore();
  if (back && reverseShade) {
    ctx.scale(-1, 1);
    ctx.translate(-crease, 0);
    ctx.transform(nx, -ny, ny, nx, 0, 0);
    shadeBinding(ctx, width, height, reverseShade);
  }
  ctx.restore();
}

/** Draw in page coordinates, with the binding at x=0 and the paper to the right. */
export function shadeBinding(ctx: Context, width: number, height: number, opacity: number) {
  if (!opacity) return;
  const size = Math.min(height / 30, width * 0.09);
  const shade = ctx.createLinearGradient(0, 0, size, 0);
  shade.addColorStop(0, `rgba(0,0,0,${opacity})`);
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, -height / 2, size, height);
}
