import { createCanvas, Path2D } from '@napi-rs/canvas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sharpen } from './detail';
import { paint, type Turn } from './paint';
import type { Sheet } from './pdf';

beforeEach(() => {
  vi.stubGlobal('Path2D', Path2D);
});
afterEach(() => vi.unstubAllGlobals());

function page(number: number, width = 200, height = 300, color = 'white') {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  return { number, width, height, canvas } as unknown as Sheet;
}

function render(
  pages: Sheet[],
  count = 12,
  turn?: Partial<Turn>,
  clientWidth = 500,
  width = clientWidth,
) {
  const surface = Object.assign(createCanvas(width, 360), { clientWidth, clientHeight: 360 });
  const active = turn && {
    next: [],
    direction: 1,
    progress: 0.04,
    effect: 'flip',
    single: false,
    corner: 1,
    lift: 6,
    ...turn,
  };
  paint(surface as unknown as HTMLCanvasElement, pages, { zoom: 1, x: 0, y: 0 }, count, active);
  const pixels = surface.getContext('2d').getImageData(0, 180, width, 1).data;
  return (x: number) => pixels[x * 4];
}

it.each([1, 12])('shades only the binding on cover %i, above the detail crop', (number) => {
  const cover = page(number, 200, 300, 'black');
  cover.detail = { canvas: page(number).canvas, x: 0, y: 0, width: 200, height: 300 };
  const pixel = render([cover]);
  const inward = (n: number) => pixel(number === 1 ? 150 + n : 349 - n);
  expect(inward(0)).toBeCloseTo(number === 1 ? 219 : 209, -1);
  expect(inward(4)).toBeGreaterThan(inward(0));
  expect(inward(4)).toBeLessThan(250);
  expect(inward(10)).toBe(255);
  expect(inward(199)).toBe(255);
});

it('caps narrow fades and leaves single interiors, one-page issues and outer margins clear', () => {
  expect(render([page(1, 40)])(234)).toBe(255);
  for (const pixel of [render([page(6)]), render([page(1)], 1)]) {
    expect([pixel(150), pixel(349)]).toEqual([255, 255]);
  }
  const open = render([page(10), page(11)], 11);
  expect(open(50)).toBe(255);
  expect(open(449)).toBe(255);
  expect(open(249)).toBeLessThan(open(250));
});

it.each([1, 12])(
  'keeps cover %i shaded through pickup, a held curl, cancellation and landing',
  (number) => {
    const cover = [page(number)];
    const direction = number === 1 ? 1 : -1;
    const x = number === 1 ? 151 : 348;
    const resting = render(cover)(x);
    expect(resting).toBeLessThan(230);
    for (const single of [false, true]) {
      const inside = single ? [page(6)] : [page(6), page(7)];
      for (const progress of [0.015, 0.16, 0.02, 0]) {
        const moving = render(cover, 12, { direction, single, next: inside, progress, settle: 0 });
        expect(Math.abs(moving(x) - resting)).toBeLessThanOrEqual(2);
      }
      const waiting = render(cover, 12, { direction, single });
      expect(Math.abs(waiting(x) - resting)).toBeLessThanOrEqual(2);
      for (const progress of [0.9999, 1]) {
        const closing = render(inside, 12, {
          direction: -direction,
          single,
          next: cover,
          progress,
          lift: 0,
        });
        expect(Math.abs(closing(x) - resting)).toBeLessThanOrEqual(3);
      }
    }
  },
);

it.each([
  [2, 948],
  [10, 948],
  [10, 474],
  [2, 300],
])('matches the two linear binding profiles from page %i at height %i', (n, h) => {
  const w = Math.round((h * 2) / 3);
  const pixel = render([page(n, w, h), page(n + 1, w, h)]);
  const reach = h / 30;
  if (h === 948) {
    expect(Math.abs(pixel(249) - 205)).toBeLessThanOrEqual(1);
    expect(Math.abs(pixel(250) - 218)).toBeLessThanOrEqual(1);
  }
  for (let d = 0; d <= Math.ceil(reach) + 4; d++) {
    const fade = Math.max(0, 1 - (d + 0.5) / reach);
    expect(Math.abs(pixel(249 - d) - 255 * (1 - 0.2 * fade))).toBeLessThan(1.5);
    expect(Math.abs(pixel(250 + d) - 255 * (1 - 0.15 * fade))).toBeLessThan(1.5);
  }
});

it.each([1, -1])('keeps left and right lighting when turning in direction %i', (direction) => {
  const from = [page(8), page(9)];
  const next = direction > 0 ? [page(10), page(11)] : [page(6), page(7)];
  const resting = render(from);
  for (const progress of [0.015, 0.18, 0.04, 0.99999, 1]) {
    const pixel = render(from, 12, { direction, progress, next, lift: 0, settle: 0 });
    for (const x of [246, 248, 249, 250, 251, 253])
      expect(Math.abs(pixel(x) - resting(x))).toBeLessThanOrEqual(2);
  }
  const waiting = render(from, 12, { direction });
  for (const x of [249, 250]) expect(Math.abs(waiting(x) - resting(x))).toBeLessThanOrEqual(2);
});

it.each([
  [1875, 1875, 200],
  [1874, 1874, 200],
  [1874, 1874, 199],
  [1201, 1201, 200],
  [1025, 1537, 200],
  [1025, 1538, 177],
])(
  'snaps a %ipx spread to physical pixels at output width %i with left sheet width %i',
  (css, width, left) => {
    const pages = [page(10, left), page(11)];
    const seam = Math.round(width / 2 + ((left - 200) / 2) * (width / css));
    for (const turn of [
      undefined,
      {},
      { next: [page(8, left), page(9)], direction: -1, settle: 0, progress: 0.16 },
    ]) {
      const pixel = render(pages, 12, turn, css, width);
      expect(Math.abs(pixel(seam - 1) - 207)).toBeLessThanOrEqual(2);
      expect(Math.abs(pixel(seam) - 219)).toBeLessThanOrEqual(2);
    }
  },
);

it('keeps zoomed detail crops on output pixels on both sides of a mixed spread', async () => {
  const surface = Object.assign(createCanvas(1538, 540), {
    clientWidth: 1025,
    clientHeight: 360,
  }) as unknown as HTMLCanvasElement;
  const view = { zoom: 1.8, x: 13.4, y: 0 };
  const pages = [page(10, 177), page(11)];
  const sx = (surface.width / surface.clientWidth) * view.zoom;
  const seam = Math.round(
    surface.width / 2 + view.x * (surface.width / surface.clientWidth) - 11.5 * sx,
  );
  vi.stubGlobal('document', { createElement: () => createCanvas(1, 1) });
  for (const sheet of pages) {
    sheet.page = {
      getViewport: () => ({ width: sheet.width }),
      render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Missing detail context');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'black';
        ctx.fillRect(sheet.number === 10 ? canvas.width - 50 : 49, 0, 1, canvas.height);
        return { promise: Promise.resolve() };
      },
    } as unknown as Sheet['page'];
  }
  await new Promise<void>((resolve) =>
    sharpen(surface, pages, view, new AbortController().signal, () => {
      if (pages.every((p) => p.detail)) resolve();
    }),
  );
  paint(surface, pages, view, 12);
  const ctx = surface.getContext('2d');
  if (!ctx) throw new Error('Missing output context');
  const row = ctx.getImageData(seam - 51, 270, 102, 1).data;
  for (const i of [1, 100])
    expect([row[(i - 1) * 4], row[i * 4], row[(i + 1) * 4]]).toEqual([255, 0, 255]);
});

it.each([
  [1, -1],
  [1, 1],
  [-1, -1],
  [-1, 1],
])(
  'keeps the diagonal pull attached and the printed edge continuous (direction %i, corner %i)',
  (direction, corner) => {
    // The reported 597 × 844 page-3 drag. Green under the dark sheet exposes
    // any missing triangles. The taller canvas also catches footer overruns.
    const surface = Object.assign(createCanvas(1400, 1120), {
      clientWidth: 1400,
      clientHeight: 1120,
    });
    const paper = (n: number) => page(n, 597, 844, '#440000');
    const from = [paper(2), paper(3)];
    const next = [paper(4), page(5, 597, 844, 'lime')];
    paint(surface as unknown as HTMLCanvasElement, from, { zoom: 1, x: 0, y: 0 }, 12, {
      direction,
      corner,
      progress: 905 / 1194,
      lift: 506,
      single: false,
      effect: 'flip',
      settle: 0,
      next: direction > 0 ? next : next.reverse(),
    });
    const ctx = surface.getContext('2d');
    const pixels = ctx.getImageData(direction > 0 ? 700 : 103, 138, 597, 844).data;
    const green = (x: number, y: number) =>
      pixels[4 * ((corner < 0 ? y : 843 - y) * 597 + (direction > 0 ? x : 596 - x)) + 1];
    expect(green(2, 2)).toBeLessThan(5);
    let previous = 0;
    let jump = 0;
    let leak = 0;
    for (let y = 24; y < 790; y++) {
      let edge = 0;
      while (edge < 597 && green(edge, y) < 100) edge++;
      if (previous) jump = Math.max(jump, Math.abs(edge - previous));
      previous = edge;
      for (let x = 0; x < edge - 2; x++) leak = Math.max(leak, green(x, y));
    }
    expect(previous).toBeGreaterThan(500);
    expect(previous).toBeLessThan(596);
    expect(jump).toBeLessThanOrEqual(2);
    expect(leak).toBeLessThan(50);
    const footer = ctx.getImageData(0, corner < 0 ? 1015 : 104, 1400, 1).data;
    expect(footer.some((value, i) => i % 4 === 0 && value > 20)).toBe(false);
  },
);

it.each([
  [2342, 1121, 1874, 897],
  [390, 716, 780, 1432],
  [1875, 910, 1875, 910],
  [1874, 910, 1874, 910],
])(
  'keeps dark cover edges opaque on a %ipx viewport during pickup',
  (clientWidth, clientHeight, width, height) => {
    const single = clientWidth === 390;
    const h = single ? 364 / 0.70712 : clientHeight - 66;
    const w = h * 0.70712;
    const cover = page(1, w, h, '#080808');
    const surface = Object.assign(createCanvas(width, height), { clientWidth, clientHeight });
    const canvas = surface as unknown as HTMLCanvasElement;
    const view = { x: 0, y: 0, zoom: 1 };
    const left = Math.round((width - (w * width) / clientWidth) / 2);
    const top = Math.round((height - (h * height) / clientHeight) / 2);
    const rows = () =>
      [top, height - 1 - top].map(
        (y) =>
          surface
            .getContext('2d')
            .getImageData(left + 3, y, Math.floor(((w * width) / clientWidth) * 0.45), 1).data,
      );
    paint(canvas, [cover], view, 12);
    const rest = rows();
    paint(canvas, [cover], view, 12, {
      direction: 1,
      corner: -1,
      progress: 0.125,
      lift: w * 0.245,
      single,
      settle: 0,
      effect: 'flip',
      next: single ? [page(2, w, h)] : [page(2, w, h), page(3, w, h)],
    });
    for (const [j, row] of rows().entries()) {
      expect(row.some((value, i) => i % 4 === 0 && value > rest[j][i] + 2)).toBe(false);
    }
  },
);

it.each([
  [0.72, 245],
  [0.8, 230],
])('retains the white paper backing during a phone fade at %f', (progress, minimum) => {
  const pixel = render([page(3)], 12, { single: true, progress, lift: 0, next: [page(4)] });
  expect(pixel(152)).toBeGreaterThanOrEqual(minimum);
});

it.each([
  [921, 223],
  [1111, 229],
])('keeps the reverse against the lower crease at pull %i × %i', (dx, dy) => {
  const surface = Object.assign(createCanvas(1400, 910), { clientWidth: 1400, clientHeight: 910 });
  const pages = [page(2, 597, 844), page(3, 597, 844, 'blue')];
  const next = [page(4, 597, 844, 'red'), page(5, 597, 844, 'lime')];
  paint(surface as unknown as HTMLCanvasElement, pages, { zoom: 1, x: 0, y: 0 }, 12, {
    next,
    progress: dx / 1194,
    lift: dy,
    corner: -1,
    direction: 1,
    effect: 'flip',
    single: false,
    settle: 0,
  });
  const ctx = surface.getContext('2d');
  for (const y of [810, 840, 865]) {
    const row = ctx.getImageData(700, y, 597, 1).data;
    const reveal = row.findIndex((v, i) => i % 4 === 1 && v > 128);
    expect(reveal).toBeGreaterThan(12);
    expect(row[reveal - 13]).toBeGreaterThan(120);
  }
  expect(ctx.getImageData(0, 909, 1400, 1).data.some((v, i) => i % 4 === 0 && v > 100)).toBe(false);
});

it('keeps a constrained phone sheet opaque until its visible corner travels far enough', () => {
  const surface = Object.assign(createCanvas(380, 524), { clientWidth: 380, clientHeight: 524 });
  paint(
    surface as unknown as HTMLCanvasElement,
    [page(3, 354, 500, '#080808')],
    { zoom: 1, x: 0, y: 0 },
    12,
    {
      single: true,
      progress: 0.73,
      lift: 300,
      corner: -1,
      direction: 1,
      settle: 0,
      effect: 'flip',
      next: [page(4, 354, 500)],
    },
  );
  expect(surface.getContext('2d').getImageData(25, 504, 1, 1).data[0]).toBeLessThan(20);
});

// The hand constraint moves the printed rule to the right. Sample the same
// length of the line on both the raw projection and the held sheet.
it.each([
  [undefined, 700],
  [0, 735],
] as const)(
  'keeps a printed rule straight across the tilted reverse (settle %s)',
  (settle, start) => {
    const surface = Object.assign(createCanvas(1400, 910), {
      clientWidth: 1400,
      clientHeight: 910,
    });
    const back = page(4, 597, 844);
    const print = back.canvas.getContext('2d');
    if (!print) throw new Error('Missing print context');
    print.fillStyle = 'black';
    print.fillRect(0, 420, 597, 5);
    paint(
      surface as unknown as HTMLCanvasElement,
      [page(2, 597, 844), page(3, 597, 844)],
      { zoom: 1, x: 0, y: 0 },
      12,
      {
        next: [back, page(5, 597, 844)],
        progress: 875 / 1194,
        lift: 320,
        corner: -1,
        direction: 1,
        effect: 'flip',
        single: false,
        settle,
      },
    );
    const ctx = surface.getContext('2d');
    const samples = [];
    for (let x = start; x <= start + 195; x += 15) {
      const column = ctx.getImageData(x, 200, 1, 500).data;
      const y = column.findIndex((v, i) => i % 4 === 0 && v < 70) / 4;
      expect(y).toBeGreaterThan(0);
      samples.push(y);
    }
    const slope = (samples[samples.length - 1] - samples[0]) / (samples.length - 1);
    for (const [i, y] of samples.entries())
      expect(Math.abs(y - samples[0] - slope * i)).toBeLessThan(1.5);
  },
);

it.each([1, -1])(
  'keeps the midturn contrast and fades the moving band on landing (%i)',
  (direction) => {
    const from = [page(8), page(9)];
    const next = direction > 0 ? [page(10), page(11)] : [page(6), page(7)];
    // Sample white paper on the moving face, excluding the rim and its cast shadow.
    function darkest(progress: number, start: number, end: number) {
      const pixel = render(from, 12, { direction, progress, next, lift: 0 });
      let minimum = 255;
      for (let x = start; x <= end; x++) {
        minimum = Math.min(minimum, pixel(direction > 0 ? 250 + x : 249 - x));
      }
      return minimum;
    }
    expect(darkest(0.5, 60, 80)).toBeLessThan(220);
    expect(darkest(0.87, 6, 16)).toBeGreaterThanOrEqual(241);
    expect(darkest(0.93, 3, 8)).toBeGreaterThanOrEqual(248);
  },
);
