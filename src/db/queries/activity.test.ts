import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { testDb } from '../test-db';
import { claimUndo, logActivity, returnUndo } from './activity';

const UNDO = { kind: 'messages', now: 'archived', before: [{ id: 1, status: 'new' }] };

async function withEntry(undo: unknown) {
  const ctx = testDb();
  await logActivity(ctx.db, {
    editorId: null,
    action: 'update',
    entityType: 'sumat',
    summary: 'Archived 1 Sumat letter',
    undo,
  });
  return ctx;
}

const stored = (sqlite: DatabaseSync, id = 1) =>
  (sqlite.prepare('select undo from activity_log where id = ?').get(id) as { undo: string | null })
    .undo;

describe('logActivity', () => {
  it('stores the undo, and leaves person, area and entity empty when not given', async () => {
    const { sqlite } = await withEntry(UNDO);
    expect(JSON.parse(stored(sqlite) as string)).toEqual(UNDO);
    expect(sqlite.prepare('select person_id, area, entity_id from activity_log').get()).toEqual({
      person_id: null,
      area: null,
      entity_id: null,
    });
    sqlite.close();
  });

  it('stores no undo for a change that cannot be undone', async () => {
    const { sqlite } = await withEntry(undefined);
    expect(stored(sqlite)).toBeNull();
    sqlite.close();
  });
});

describe('claimUndo', () => {
  it('lets one request take an undo, once', async () => {
    const { db, sqlite } = await withEntry(UNDO);
    expect(await claimUndo(db, 1)).toBe(true);
    expect(stored(sqlite)).toBeNull();
    expect(await claimUndo(db, 1)).toBe(false);
    sqlite.close();
  });

  it('gives it to only one of two requests that arrive together', async () => {
    const { db, sqlite } = await withEntry(UNDO);
    const taken = await Promise.all([claimUndo(db, 1), claimUndo(db, 1)]);
    expect(taken.filter(Boolean)).toHaveLength(1);
    sqlite.close();
  });

  it('takes nothing from a change with no undo, or one that does not exist', async () => {
    const { db, sqlite } = await withEntry(undefined);
    expect(await claimUndo(db, 1)).toBe(false);
    expect(await claimUndo(db, 999)).toBe(false);
    sqlite.close();
  });

  it('can be put back when applying it failed, and then taken again', async () => {
    const { db, sqlite } = await withEntry(UNDO);
    expect(await claimUndo(db, 1)).toBe(true);
    await returnUndo(db, 1, UNDO);
    expect(JSON.parse(stored(sqlite) as string)).toEqual(UNDO);
    expect(await claimUndo(db, 1)).toBe(true);
    sqlite.close();
  });
});
