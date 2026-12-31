import { describe, expect, it } from 'vitest';
import {
  DUPLICATE_NOTE,
  isTriageAction,
  parseIds,
  planTriage,
  type TriageRow,
  triageSummary,
  undoOf,
  withDuplicateNote,
} from './triage';

const row = (id: number, status: TriageRow['status'], notes: string | null = null): TriageRow => ({
  id,
  status,
  notes,
});

describe('parseIds', () => {
  it('keeps whole positive numbers once, in the order given', () => {
    expect(parseIds(['3', '1', '3', '2'])).toEqual([3, 1, 2]);
    expect(parseIds('7')).toEqual([7]);
    expect(parseIds(undefined)).toEqual([]);
  });

  it('drops anything that is not a plain number', () => {
    expect(parseIds(['0', '-4', '1.5', '1e3', ' 2', '2 ', 'abc', '', '1234567890'])).toEqual([]);
    expect(parseIds(['999999999'])).toEqual([999999999]);
  });
});

describe('withDuplicateNote', () => {
  it('writes the note when there is none, or only blanks', () => {
    expect(withDuplicateNote(null)).toBe(DUPLICATE_NOTE);
    expect(withDuplicateNote('  \n')).toBe(DUPLICATE_NOTE);
  });

  it('adds the note below what the editors wrote', () => {
    expect(withDuplicateNote('Ask the dean first. \n')).toBe(
      `Ask the dean first.\n${DUPLICATE_NOTE}`,
    );
  });

  it('never writes the note twice', () => {
    const once = withDuplicateNote('Ask the dean first.');
    expect(withDuplicateNote(once)).toBe(once);
  });
});

describe('planTriage', () => {
  it('moves every letter and remembers where each one was', () => {
    const plan = planTriage([row(1, 'new'), row(2, 'shortlisted'), row(3, 'archived')], 'archived');
    expect(plan.status).toBe('archived');
    expect(plan.changes).toEqual([
      { id: 1, from: 'new' },
      { id: 2, from: 'shortlisted' },
    ]);
    expect(undoOf(plan)).toEqual({
      kind: 'messages',
      now: 'archived',
      before: [
        { id: 1, status: 'new' },
        { id: 2, status: 'shortlisted' },
      ],
    });
  });

  it('leaves letters that are already there out of the change and the undo', () => {
    const plan = planTriage([row(1, 'shortlisted')], 'shortlisted');
    expect(plan).toMatchObject({ changes: [], skipped: 0 });
    expect(undoOf(plan).before).toEqual([]);
  });

  it('only lets a published letter be archived', () => {
    const rows = [row(1, 'published'), row(2, 'new')];
    expect(planTriage(rows, 'shortlisted')).toMatchObject({
      changes: [{ id: 2, from: 'new' }],
      skipped: 1,
    });
    expect(planTriage(rows, 'new')).toMatchObject({ changes: [], skipped: 1 });
    expect(planTriage(rows, 'archived').changes.map((c) => c.id)).toEqual([1, 2]);
  });

  it('marks a duplicate without losing the editors’ notes, and remembers them', () => {
    const plan = planTriage([row(1, 'new', 'Ask the dean.'), row(2, 'new')], 'duplicate');
    expect(plan.status).toBe('archived');
    expect(plan.changes).toEqual([
      {
        id: 1,
        from: 'new',
        notes: { was: 'Ask the dean.', now: `Ask the dean.\n${DUPLICATE_NOTE}` },
      },
      { id: 2, from: 'new', notes: { was: null, now: DUPLICATE_NOTE } },
    ]);
    expect(undoOf(plan).before).toEqual([
      {
        id: 1,
        status: 'new',
        notes: { was: 'Ask the dean.', now: `Ask the dean.\n${DUPLICATE_NOTE}` },
      },
      { id: 2, status: 'new', notes: { was: null, now: DUPLICATE_NOTE } },
    ]);
  });

  it('adds the duplicate note to a letter that is already archived, once', () => {
    const plan = planTriage([row(1, 'archived'), row(2, 'archived', DUPLICATE_NOTE)], 'duplicate');
    expect(plan.changes).toEqual([
      { id: 1, from: 'archived', notes: { was: null, now: DUPLICATE_NOTE } },
    ]);
  });

  it('writes no notes for a letter that already carries the duplicate note', () => {
    const plan = planTriage([row(1, 'new', DUPLICATE_NOTE)], 'duplicate');
    expect(plan.changes).toEqual([{ id: 1, from: 'new' }]);
  });
});

describe('triageSummary and isTriageAction', () => {
  it('counts letters in words', () => {
    expect(triageSummary('archived', 1)).toBe('Archived 1 Sumat letter');
    expect(triageSummary('duplicate', 12)).toBe('Marked as duplicate 12 Sumat letters');
  });

  it('knows the four actions and nothing else', () => {
    expect(['shortlisted', 'archived', 'new', 'duplicate'].every(isTriageAction)).toBe(true);
    expect(isTriageAction('published')).toBe(false);
    expect(isTriageAction('notes')).toBe(false);
  });
});
