import { expect, it } from 'vitest';
import { cornerAt, cornerPose } from './corner';
import type { Sheet } from './pdf';

const sheet = (width: number, height: number) => ({ width, height }) as Sheet;
const spread = [sheet(632, 948), sheet(632, 948)];

it.each([
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
])('finds the free corner %i, %i within the measured area', (direction, corner) => {
  const at = (across: number, down: number) =>
    cornerAt(spread, direction * (632 - across), corner * (474 - down));
  expect(at(0, 0)).toEqual({ direction, corner, across: 0, down: 0 });
  expect(at(60, 150)).toEqual({ direction, corner, across: 60, down: 150 });
  expect(at(61, 10)).toBeUndefined();
  expect(at(10, 151)).toBeUndefined();
  expect(at(-0.4, -0.4)).toMatchObject({ direction, corner });
  expect(at(-1, 10)).toBeUndefined();
  expect(at(10, -4)).toBeUndefined();
});

it('uses the outer page of a mixed spread and the paper of a single cover', () => {
  expect(cornerAt([sheet(300, 400), sheet(500, 600)], 395, 295)).toBeDefined();
  expect(cornerAt([sheet(300, 400), sheet(500, 600)], -395, 295)).toBeUndefined();
  expect(cornerAt([sheet(632, 948)], 310, -470)).toEqual({
    direction: 1,
    corner: -1,
    across: 6,
    down: 4,
  });
  expect(cornerAt([sheet(632, 948)], 620, -470)).toBeUndefined();
});

it('scales the fold and leaves an edge at rest on a small page', () => {
  expect(cornerPose(spread, 1)).toEqual({ progress: 30 / 1264, lift: 30 });
  expect(cornerPose([sheet(100, 140)], 1).lift).toBe(12);
  expect(cornerAt([sheet(100, 140)], 49, 0)).toBeUndefined();
});
