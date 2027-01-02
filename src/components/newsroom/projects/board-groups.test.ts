import { expect, it } from 'vitest';
import { assigneeRows, defaultGrouping, rescheduledTime } from './board-groups';

it('groups staff by default and gives editors a single board', () => {
  expect(defaultGrouping(4, [])).toBe(true);
  for (const id of [1, 2, 3]) expect(defaultGrouping(id, [])).toBe(false);
  expect(defaultGrouping(5, ['workflow'])).toBe(false);
});

it('keeps shared work in each row once, preserves order and separates unassigned work', () => {
  const lanes = [
    {
      name: 'Ready',
      stage: 'ready' as const,
      items: [
        { id: 1, assignees: [{ personId: 1 }, { personId: 1 }, { personId: 2 }] },
        { id: 2, assignees: [] },
        { id: 3, assignees: [{ personId: 2 }] },
      ],
    },
  ];
  const rows = assigneeRows(lanes, { id: 2, name: 'X' }, new Map([[1, { id: 1, name: 'A' }]]), 0);
  expect(rows.map((r) => [r.id, r.count, r.lanes[0].items.map((t) => t.id)])).toEqual([
    [2, 2, [1, 3]],
    [1, 1, [1]],
    [-1, 1, [2]],
  ]);
  expect(assigneeRows(lanes, { id: 2, name: 'X' }, new Map(), 1).map((r) => r.id)).toEqual([1]);
});

it('preserves Manila wall time across midnight, leap days and year boundaries', () => {
  expect(rescheduledTime('2026-12-31T16:03:17.901Z', '2028-03-01')).toBe(
    '2028-02-29T16:03:17.901Z',
  );
  expect(rescheduledTime('2026-12-31T15:59:00Z', '2027-01-01')).toBe('2027-01-01T15:59:00.000Z');
});
