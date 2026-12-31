/** Sorting Sumat letters in the inbox: which letters a change touches, and how to put them back. */

import { idParam } from '../id';

export type TriageStatus = 'new' | 'shortlisted' | 'published' | 'archived';

export const TRIAGE_ACTIONS = ['shortlisted', 'archived', 'new', 'duplicate'] as const;
export type TriageAction = (typeof TRIAGE_ACTIONS)[number];

export const isTriageAction = (value: string): value is TriageAction =>
  (TRIAGE_ACTIONS as readonly string[]).includes(value);

/** Letters on one inbox page. A change never touches more than a page, so one query holds them. */
export const INBOX_PER_PAGE = 50;
export const MAX_BULK = INBOX_PER_PAGE;

export const DUPLICATE_NOTE = 'Marked as a duplicate.';

export interface TriageRow {
  id: number;
  status: TriageStatus;
  notes: string | null;
}

/** One letter a change moves: where it is now, and the notes it rewrites, if any. */
export interface TriageChange {
  id: number;
  from: TriageStatus;
  /** Only when the change writes notes: what they say now, and what they will say. */
  notes?: { was: string | null; now: string };
}

export interface TriagePlan {
  /** The status every changed letter ends up in. */
  status: TriageStatus;
  changes: TriageChange[];
  /** Letters left alone because the change doesn't apply to them. */
  skipped: number;
}

/** What the activity log keeps so a change can be undone: each letter as it was. */
export interface MessagesUndo {
  kind: 'messages';
  /** The status the change left these letters in. Undo only touches letters still there. */
  now: TriageStatus;
  before: Array<{
    id: number;
    status: TriageStatus;
    /** Only when the change wrote notes: undo puts `was` back if the notes still say `now`. */
    notes?: { was: string | null; now: string };
  }>;
}

/** Undo records written before letters were restored one by one: one status for all. */
export interface LegacyMessagesUndo {
  kind: 'messages';
  ids: number[];
  status: TriageStatus;
}

/** Record numbers from a form field, without repeats. Anything else is ignored. */
export function parseIds(value: string | string[] | undefined): number[] {
  const ids = new Set<number>();
  for (const v of ([] as string[]).concat(value ?? [])) {
    const id = idParam(v);
    if (id) ids.add(id);
  }
  return [...ids];
}

/** Adds the duplicate note below whatever the editors already wrote. Never writes it twice. */
export function withDuplicateNote(notes: string | null): string {
  if (!notes?.trim()) return DUPLICATE_NOTE;
  return notes.includes(DUPLICATE_NOTE) ? notes : `${notes.trimEnd()}\n${DUPLICATE_NOTE}`;
}

const TARGET: Record<TriageAction, TriageStatus> = {
  shortlisted: 'shortlisted',
  archived: 'archived',
  new: 'new',
  duplicate: 'archived',
};

/**
 * What a change does to the letters as they stand now. A published letter can only be
 * archived (the inbox offers nothing else), and a letter already in its place is left alone.
 */
export function planTriage(rows: readonly TriageRow[], action: TriageAction): TriagePlan {
  const status = TARGET[action];
  const plan: TriagePlan = { status, changes: [], skipped: 0 };
  for (const row of rows) {
    if (row.status === 'published' && status !== 'archived') {
      plan.skipped++;
      continue;
    }
    const now = action === 'duplicate' ? withDuplicateNote(row.notes) : undefined;
    const notes = now !== undefined && now !== row.notes ? { was: row.notes, now } : undefined;
    if (row.status === status && !notes) continue;
    plan.changes.push(
      notes ? { id: row.id, from: row.status, notes } : { id: row.id, from: row.status },
    );
  }
  return plan;
}

/** The undo record for a plan. */
export const undoOf = (plan: TriagePlan): MessagesUndo => ({
  kind: 'messages',
  now: plan.status,
  before: plan.changes.map((c) => ({ id: c.id, status: c.from, notes: c.notes })),
});

const LABEL: Record<TriageAction, string> = {
  shortlisted: 'Shortlisted',
  archived: 'Archived',
  new: 'Moved back to New',
  duplicate: 'Marked as duplicate',
};

export const triageSummary = (action: TriageAction, count: number) =>
  `${LABEL[action]} ${count} Sumat ${count === 1 ? 'letter' : 'letters'}`;
