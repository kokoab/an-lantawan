import { describe, expect, it } from 'vitest';
import { newsroomAction } from '../../../core/newsroom-rules';
import { keyboardTarget, moveEvent, moveRows } from './moves';
import { groupRows, newRow, newTab, readPlan } from './plan';

describe('Moving work in Plan', () => {
  const first = { ...newRow(), eventId: 1, requirements: 'Keep the brief' };
  const second = newRow();
  const third = newRow();
  const other = newRow([], '', 'other');
  const rows = [second, other, first, third];
  const groups = groupRows([second, first, third], [1, 2]);
  it('moves checked drafts in visual order into an empty event without touching other tabs', () => {
    const next = moveRows(rows, groups, new Set([third.rowId, first.rowId]), { eventId: 2 });
    expect(next).toEqual([{ ...first, eventId: 2 }, other, { ...third, eventId: 2 }, second]);
    expect(next?.[1]).toBe(other);
    expect(first.eventId).toBe(1);
    expect(groupRows(next?.filter((r) => r.tabId === 'main') ?? [], [1, 2])[0].rows).toEqual([]);
  });
  it('inserts above or below a row, including a return to standalone', () => {
    const ids = new Set([first.rowId]);
    const moved = { ...first, eventId: null };
    expect(moveRows(rows, groups, ids, { eventId: null, rowId: second.rowId })).toEqual([
      moved,
      other,
      second,
      third,
    ]);
    expect(
      moveRows(rows, groups, ids, { eventId: null, rowId: second.rowId, after: true }),
    ).toEqual([second, other, moved, third]);
    expect(moveRows([first], groupRows([first]), ids, { eventId: null })).toEqual([moved]);
    expect(
      moveRows(rows, groups, new Set([third.rowId]), { eventId: null, rowId: second.rowId }),
    ).toEqual([first, other, third, second]);
  });
  it('ignores unchanged moves and stale targets', () => {
    for (const to of [
      { eventId: 1 },
      { eventId: 1, rowId: first.rowId },
      { eventId: 99 },
      { eventId: 2, rowId: 'gone' },
    ])
      expect(moveRows(rows, groups, new Set([first.rowId]), to)).toBeUndefined();
    expect(moveEvent(groups, 1, { eventId: 2 })).toBeUndefined();
  });
  it('persists a whole event moved below standalone across a save and reload', () => {
    const order = moveEvent(groups, 1, { eventId: null, after: true });
    expect(order).toEqual({ eventIds: [2, 1], standaloneIndex: 1 });
    const document = { tabs: [{ ...newTab('Beats', 'main'), ...order }], rows: [first, second] };
    const saved = newsroomAction.parse({
      action: 'savePlan',
      projectId: 1,
      title: 'Plan',
      month: '2027-02',
      version: 0,
      document,
    });
    if (saved.action !== 'savePlan') throw Error('Invalid action');
    const {
      tabs: [tab],
      rows: copy,
    } = readPlan(saved.document);
    expect(
      groupRows(copy, tab.eventIds, new Map(), tab.standaloneIndex).map((g) => [
        g.eventId,
        g.offset,
      ]),
    ).toEqual([
      [2, 0],
      [null, 0],
      [1, 1],
    ]);
  });
  it('supports keyboard moves to adjacent events, rows and a new standalone group', () => {
    const ids = new Set([second.rowId]);
    const from = { eventId: null, rowId: second.rowId };
    expect(keyboardTarget(groups, from, ids, 'ArrowLeft')).toEqual({ eventId: 2 });
    expect(keyboardTarget(groups, from, ids, 'ArrowDown')).toEqual({
      eventId: null,
      rowId: third.rowId,
      after: true,
    });
    expect(keyboardTarget(groups, { eventId: 2 }, new Set(), 'ArrowDown')).toEqual({
      eventId: null,
      after: true,
    });
    expect(
      keyboardTarget(
        groupRows([first]),
        { eventId: 1, rowId: first.rowId },
        new Set([first.rowId]),
        'ArrowRight',
      ),
    ).toEqual({ eventId: null });
  });
});
