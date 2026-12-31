import { describe, expect, it } from 'vitest';
import { autoLift, curl, releasePose, sweep, turnCurl, turnDuration } from './fold';
import type { Turn } from './paint';
import type { Sheet } from './pdf';

describe('page curl', () => {
  it.each([
    [486, 690, 452, 124],
    [486, 690, 452, 35],
    [364, 515, 166, 51],
    [600, 240, 800, 100],
  ])('puts the reflected free corner at the pointer on a %d × %d page', (w, h, dx, dy) => {
    const { nx, ny, crease, radius } = curl(w, h, dx / (2 * w), dy);
    const distance = w * nx + (h / 2) * ny - crease;
    expect(2 * distance * nx).toBeCloseTo(dx);
    expect(2 * distance * ny).toBeCloseTo(dy);
    expect(distance).toBeGreaterThan((radius * Math.PI) / 2);
  });

  it('keeps the crease on the sheet and the binding in place on extreme pulls', () => {
    for (const progress of [0, 0.001, 0.15, 0.5, 0.98, 1]) {
      for (const lift of [-800, 0, 800]) {
        const { nx, ny, crease, radius } = curl(400, 600, progress, lift);
        expect(Math.hypot(nx, ny)).toBeCloseTo(1);
        expect(crease - 300 * ny).toBeGreaterThanOrEqual((radius * Math.PI) / 2 - 1e-9);
        expect(crease).toBeLessThanOrEqual(400 * nx + 300 * ny);
        if (progress === 0 || progress === 1) expect(radius).toBe(0);
      }
    }
  });

  it.each([
    [597, 844, 905, 506],
    [597, 844, 982, 568],
    [354, 500, 536, 300],
  ])(
    'holds the full bend clear of the spine and the far corner on %i × %i diagonal pulls',
    (w, h, dx, dy) => {
      const { nx, ny, crease, radius } = curl(w, h, dx / (2 * w), dy);
      const arc = (radius * Math.PI) / 2;
      expect(crease - (h * ny) / 2).toBeGreaterThanOrEqual(arc - 1e-9);
      expect(w * nx - (h * ny) / 2 - crease).toBeLessThanOrEqual(1e-9);
      expect(w * nx + (h * ny) / 2 - crease).toBeGreaterThan(arc);
      expect(ny).toBeGreaterThan(0.35);
      expect(radius).toBeGreaterThan(w * 0.04);
    },
  );

  it.each([0, 30])(
    'follows a deep drag and releases without retreating after a %ipx pickup',
    (grip) => {
      const width = 597;
      const height = 844;
      const poses = [
        [0, 0],
        [113, 81],
        [458, 255],
        [896, 503],
        [982, 568],
        [1163, 625],
        [1194 - grip, -grip],
      ];
      let previous = 0;
      for (let j = 1; j < poses.length; j++) {
        const [px, py] = poses[j - 1];
        const [x, y] = poses[j];
        for (let i = 1; i <= 30; i++) {
          const progress = (px + grip + ((x - px) * i) / 30) / (2 * width);
          const { nx, ny, crease } = curl(width, height, progress, py + grip + ((y - py) * i) / 30);
          const travel = 2 * (width * nx + (height * ny) / 2 - crease) * nx;
          expect(travel).toBeGreaterThanOrEqual(previous - 1e-6);
          previous = travel;
        }
        if (x >= 896) expect(previous).toBeGreaterThan(750);
      }
      expect(previous).toBeCloseTo(1194);
    },
  );

  it.each([
    [967, 450],
    [896, 503],
    [982, 568],
    [920, 315],
    [1111, 229],
  ])('eases the transformed grip from %i × %i without a second projection', (dx, dy) => {
    const page = { width: 597, height: 844 } as Sheet;
    const turn: Turn = {
      next: [page],
      direction: 1,
      progress: dx / 1194,
      lift: dy,
      corner: -1,
      single: false,
      effect: 'flip',
    };
    const held = turnCurl(page, turn, 910);
    let previous = [held.progress * 1194, held.visibleLift];
    let speed = 0;
    for (let i = 0; i <= 36; i++) {
      turn.release = releasePose(held, 1, i / 36, true);
      const { nx, ny, radius, crease, tilt } = turnCurl(page, turn, 910);
      const reach = 597 * nx + 422 * ny - crease;
      const x = 2 * reach * nx;
      const y = 2 * reach * ny - tilt * (reach + radius * (1 - Math.PI / 2));
      expect(x).toBeGreaterThanOrEqual(previous[0] - 1e-6);
      expect(y).toBeLessThanOrEqual(previous[1] + 1e-6);
      const step = Math.hypot(x - previous[0], y - previous[1]);
      expect(step).toBeLessThan(56);
      if (i > 1) expect(Math.abs(step - speed)).toBeLessThan(6);
      speed = step;
      previous = [x, y];
    }
    expect(previous).toEqual([1194, 0]);
  });

  it.each([
    [597, 844, 896, 912, 452],
    [354, 500, 524, 572, 283],
  ])(
    'keeps a held corner continuous as the far edge clears a %ipx page',
    (width, height, stage, dx, dy) => {
      const page = { width, height } as Sheet;
      const turn: Turn = {
        next: [page],
        direction: 1,
        progress: dx / (2 * width),
        lift: 0,
        corner: -1,
        single: false,
        effect: 'flip',
        settle: 0,
      };
      let last = turnCurl(page, turn, stage);
      for (let y = 1; y <= dy + 30; y++) {
        turn.lift = y;
        const held = turnCurl(page, turn, stage);
        expect(
          Math.hypot(
            (held.progress - last.progress) * 2 * width,
            held.visibleLift - last.visibleLift,
          ),
        ).toBeLessThan(7);
        last = held;
      }
    },
  );

  it('keeps lift continuous near the end of a shallow drag', () => {
    let last = curl(597, 844, 0.96, 150).lift;
    for (let x = 1147; x < 1194; x++) {
      const { lift } = curl(597, 844, x / 1194, 150);
      expect(Math.abs(lift - last)).toBeLessThan(12);
      last = lift;
    }
  });

  it('lifts quickly and decelerates without overshooting or stopping early', () => {
    expect(sweep(0)).toBe(0);
    expect(sweep(1)).toBe(1);
    expect(sweep(0.3)).toBeGreaterThan(0.6);
    expect(autoLift(400, 0.35)).toBeGreaterThan(autoLift(400, 0.85));
    for (let i = 1; i <= 60; i++) expect(sweep(i / 60)).toBeGreaterThan(sweep((i - 1) / 60));
  });

  it('shortens travel for flicks towards the target, including cancellation', () => {
    const full = turnDuration(0, 1, 0, 450);
    expect(full).toBeGreaterThanOrEqual(840);
    expect(full).toBeLessThanOrEqual(880);
    const rest = turnDuration(0.5, 1, 0, 450);
    expect(rest).toBeLessThan(full);
    expect(turnDuration(0.5, 1, 1, 450)).toBeLessThan(rest);
    expect(turnDuration(0.5, 0, -1, 450)).toBeLessThan(rest);
    expect(turnDuration(0.5, 0, 1, 450)).toBe(rest);
  });
});

describe('dragging on the full-height desktop stage', () => {
  const page = { width: 690, height: 976 } as Sheet;
  function held(dx: number, dy: number) {
    const turn: Turn = {
      direction: 1,
      corner: -1,
      progress: dx / 1380,
      lift: dy,
      next: [page, page],
      single: false,
      effect: 'flip',
      settle: 0,
      freeDrag: true,
    };
    return turnCurl(page, turn, 1038);
  }

  it.each([
    [952, 381],
    [1104, 449],
    [1159, 459],
  ])('keeps the free corner at the pointer through a %i by %i pull', (dx, dy) => {
    const shape = held(dx, dy);
    expect(shape.progress * 1380).toBeCloseTo(dx);
    expect(shape.visibleLift).toBeCloseTo(dy);
    expect(shape.tilt).toBe(0);
    expect(shape.radius).toBeGreaterThan(0);
  });

  it('keeps the spine connected when the pointer goes beyond the reach of the paper', () => {
    for (let dx = 1; dx < 1380; dx += 19)
      for (const dy of [0, 25, 310, 488, 965]) {
        const shape = held(dx, dy);
        const { crease, ny, radius, visibleLift, progress } = shape;
        expect(crease - 488 * ny).toBeGreaterThanOrEqual((Math.PI * radius) / 2 - 1e-8);
        expect(Math.hypot(1380 * progress - 690, visibleLift)).toBeLessThanOrEqual(690.00001);
      }
  });
});
