import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { DUPLICATE_NOTE, INBOX_PER_PAGE, MAX_BULK } from '../../../core/sumat/triage';
import { triageMessages } from '../../../lib/sumat-triage';
import { applyUndo, type Undo } from '../../../lib/undo';
import { testDb } from '../../test-db';
import {
  listMessages,
  messagesForTriage,
  publishLetter,
  restoreMessages,
  saveTriage,
  TriageConflict,
} from './sumat';

const EDITOR = { id: 900, person: null };
const LOG = { action: 'update', entityType: 'sumat', summary: 'x' };

/** An in-memory database with `n` letters, oldest first: letter 1 arrived first. */
function inbox(n: number, status = 'new') {
  const ctx = testDb();
  ctx.sqlite.exec(
    "insert into editors (id, name, email) values (900, 'Desk', 'desk@example.test')",
  );
  const add = ctx.sqlite.prepare(
    "insert into sumat_messages (prompt_text, body, sent_as, status, received_at) values ('Q', ?, 'anonymous', ?, ?)",
  );
  for (let i = 1; i <= n; i++) add.run(`Letter ${i}`, status, 1_700_000_000 + i);
  return ctx;
}

const rowOf = (sqlite: DatabaseSync, id: number) =>
  sqlite.prepare('select status, notes from sumat_messages where id = ?').get(id) as {
    status: string;
    notes: string | null;
  };
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const lastUndo = (sqlite: DatabaseSync) =>
  JSON.parse(
    (
      sqlite.prepare('select undo from activity_log order by id desc limit 1').get() as {
        undo: string;
      }
    ).undo,
  ) as Undo;

const olderThan = (row: { receivedAt: Date; id: number }) => ({
  dir: 'before' as const,
  at: Math.floor(row.receivedAt.getTime() / 1000),
  id: row.id,
});
const newerThan = (row: { receivedAt: Date; id: number }) => ({
  ...olderThan(row),
  dir: 'after' as const,
});

describe('the inbox pages', () => {
  it('walks every letter, newest first, with no letter twice, and back again', async () => {
    const { db, sqlite } = inbox(230);
    const pages: Awaited<ReturnType<typeof listMessages>>[] = [];
    let page = await listMessages(db, { status: 'new', cursor: null, perPage: INBOX_PER_PAGE });
    expect(page.hasNewer).toBe(false);
    for (;;) {
      pages.push(page);
      if (!page.hasOlder) break;
      page = await listMessages(db, {
        status: 'new',
        cursor: olderThan(page.rows[page.rows.length - 1]),
        perPage: INBOX_PER_PAGE,
      });
      expect(page.hasNewer).toBe(true);
    }
    expect(pages.map((p) => p.rows.length)).toEqual([50, 50, 50, 50, 30]);
    expect(pages.flatMap((p) => p.rows.map((r) => r.id))).toEqual(ids(1, 230).reverse());

    // Newer goes back up a page at a time and ends at the top, where there is nothing newer.
    for (let i = pages.length - 1; i > 0; i--) {
      const up = await listMessages(db, {
        status: 'new',
        cursor: newerThan(pages[i].rows[0]),
        perPage: INBOX_PER_PAGE,
      });
      expect(up.rows.map((r) => r.id)).toEqual(pages[i - 1].rows.map((r) => r.id));
      expect(up.hasOlder).toBe(true);
      expect(up.hasNewer).toBe(i - 1 > 0);
    }
    sqlite.close();
  });

  it('shows nothing past the oldest letter, so the page can send the editor back', async () => {
    const { db, sqlite } = inbox(3);
    const last = await listMessages(db, {
      status: 'new',
      cursor: { dir: 'before', at: 1_700_000_001, id: 1 },
      perPage: 50,
    });
    expect(last.rows).toEqual([]);
    sqlite.close();
  });

  it('puts letters that arrived in the same second in a steady order, in both directions', async () => {
    const { db, sqlite } = inbox(0);
    sqlite.exec(`
      insert into sumat_messages (prompt_text, body, sent_as, received_at)
      values ('Q', 'a', 'anonymous', 5), ('Q', 'b', 'anonymous', 5), ('Q', 'c', 'anonymous', 5)`);
    const first = await listMessages(db, { status: 'new', cursor: null, perPage: 2 });
    expect(first.rows.map((r) => r.body)).toEqual(['c', 'b']);
    const second = await listMessages(db, {
      status: 'new',
      cursor: olderThan(first.rows[1]),
      perPage: 2,
    });
    expect(second.rows.map((r) => r.body)).toEqual(['a']);
    const back = await listMessages(db, {
      status: 'new',
      cursor: newerThan(second.rows[0]),
      perPage: 2,
    });
    expect(back.rows.map((r) => r.body)).toEqual(['c', 'b']);
    sqlite.close();
  });

  it('counts the tabs people see and never the archive', async () => {
    const { db, sqlite } = inbox(3);
    sqlite.exec(`
      update sumat_messages set status = 'shortlisted' where id = 1;
      update sumat_messages set status = 'archived' where id = 2`);
    const { counts } = await listMessages(db, { status: 'archived', cursor: null, perPage: 50 });
    expect(counts).toEqual({ new: 1, shortlisted: 1 });
    sqlite.close();
  });

  it('reads one page and the tab counts in two queries that start at the cursor, however deep', async () => {
    const { db, sqlite } = inbox(2_000);
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const prepare = sqlite.prepare.bind(sqlite);
    sqlite.prepare = (sql: string) => {
      const stmt = prepare(sql);
      const all = stmt.all.bind(stmt);
      stmt.all = (...params: never[]) => {
        calls.push({ sql, params });
        return all(...params);
      };
      return stmt;
    };
    const cursors = [
      null,
      { dir: 'before' as const, at: 1_700_001_000, id: 1000 },
      { dir: 'after' as const, at: 1_700_001_000, id: 1000 },
    ];
    for (const cursor of cursors) {
      calls.length = 0;
      await listMessages(db, { status: 'new', cursor, perPage: INBOX_PER_PAGE });
      expect(calls).toHaveLength(2);
      const plans = calls.map(({ sql, params }) =>
        (
          sqlite.prepare(`explain query plan ${sql}`).all(...(params as never[])) as Array<{
            detail: string;
          }>
        )
          .map((p) => p.detail)
          .join('\n'),
      );
      for (const plan of plans) {
        expect(plan).toContain('sumat_messages_inbox');
        expect(plan).not.toContain('TEMP B-TREE');
        expect(plan).not.toMatch(/SCAN sumat_messages(?! USING)/);
      }
      // A cursor becomes a range on the index, so a deep page costs the same as the first.
      if (cursor) expect(plans[1]).toMatch(/status=\? AND received_at[<>]/);
    }
    sqlite.prepare = prepare;
    sqlite.close();
  });
});

describe('changing many letters', () => {
  it('moves a full page in one batch with its undo, under D1’s 100 parameters', async () => {
    const { db, sqlite, batches } = inbox(130);
    const result = await triageMessages(db, EDITOR, ids(71, 70 + MAX_BULK), 'archived');
    expect(result).toEqual({ ok: true });
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(MAX_BULK + 1);
    expect(rowOf(sqlite, 71).status).toBe('archived');
    expect(rowOf(sqlite, 120).status).toBe('archived');
    expect(rowOf(sqlite, 70).status).toBe('new');
    expect(rowOf(sqlite, 121).status).toBe('new');
    const log = sqlite.prepare('select * from activity_log').get() as Record<string, unknown>;
    expect(log).toMatchObject({
      area: 'Sumat',
      editor_id: 900,
      summary: 'Archived 50 Sumat letters',
    });
    sqlite.close();
  });

  it('refuses more than a page, from the form or from code, and changes nothing', async () => {
    const { db, sqlite, batches } = inbox(120);
    expect(await triageMessages(db, EDITOR, ids(1, MAX_BULK + 1), 'archived')).toEqual({
      ok: false,
      problem: `Pick up to ${MAX_BULK} letters at a time.`,
    });
    await expect(messagesForTriage(db, ids(1, MAX_BULK + 1))).rejects.toThrow(RangeError);
    expect(await triageMessages(db, EDITOR, [], 'archived')).toMatchObject({ ok: false });
    expect(batches).toHaveLength(0);
    expect(rowOf(sqlite, 1).status).toBe('new');
    sqlite.close();
  });

  it('records no change, and no undo, when nothing would move', async () => {
    const { db, sqlite, batches } = inbox(2);
    expect(await triageMessages(db, EDITOR, [1, 2], 'new')).toEqual({ ok: true });
    expect(batches).toHaveLength(0);
    expect(sqlite.prepare('select count(*) as n from activity_log').get()).toEqual({ n: 0 });
    sqlite.close();
  });

  it('says so when only published letters were picked, and leaves them alone', async () => {
    const { db, sqlite } = inbox(2, 'published');
    expect(await triageMessages(db, EDITOR, [1, 2], 'new')).toEqual({
      ok: false,
      problem: 'Published letters can only be archived.',
    });
    expect(rowOf(sqlite, 1).status).toBe('published');
    sqlite.close();
  });

  it('saves neither the change nor the log if the log can’t be written', async () => {
    const { db, sqlite } = inbox(3);
    const plan = {
      status: 'archived' as const,
      changes: [{ id: 1, from: 'new' as const }],
      skipped: 0,
    };
    await expect(saveTriage(db, plan, { ...LOG, editorId: 12345 })).rejects.toThrow();
    expect(rowOf(sqlite, 1).status).toBe('new');
    sqlite.close();
  });
});

describe('notes', () => {
  it('keeps what editors wrote when a letter is marked as a duplicate', async () => {
    const { db, sqlite } = inbox(3);
    sqlite.exec("update sumat_messages set notes = 'Ask the dean.' where id = 1");
    await triageMessages(db, EDITOR, [1, 2, 3], 'duplicate');
    expect(rowOf(sqlite, 1)).toEqual({
      status: 'archived',
      notes: `Ask the dean.\n${DUPLICATE_NOTE}`,
    });
    expect(rowOf(sqlite, 2)).toEqual({ status: 'archived', notes: DUPLICATE_NOTE });
    expect(rowOf(sqlite, 3).notes).toBe(DUPLICATE_NOTE);
    sqlite.close();
  });

  it('leaves notes alone on every other change', async () => {
    const { db, sqlite } = inbox(1);
    sqlite.exec("update sumat_messages set notes = 'Keep me.' where id = 1");
    await triageMessages(db, EDITOR, [1], 'archived');
    expect(rowOf(sqlite, 1)).toEqual({ status: 'archived', notes: 'Keep me.' });
    sqlite.close();
  });
});

describe('letters that change while an editor works', () => {
  /** Runs `race` just before the next batch is sent, as another editor's save would. */
  function raceBeforeBatch(db: ReturnType<typeof inbox>['db'], race: () => void) {
    const send = db.batch.bind(db);
    db.batch = ((queries: never) => {
      race();
      return send(queries);
    }) as typeof db.batch;
  }
  const TRY_AGAIN = 'Someone changed those letters a moment ago. Nothing was moved. Try again.';
  const logged = (sqlite: DatabaseSync) =>
    (sqlite.prepare('select count(*) as n from activity_log').get() as { n: number }).n;

  it('does not overwrite notes someone saved after the letters were read', async () => {
    const { db, sqlite } = inbox(3);
    raceBeforeBatch(db, () =>
      sqlite.exec("update sumat_messages set notes = 'Ask the dean first.' where id = 2"),
    );
    expect(await triageMessages(db, EDITOR, [1, 2, 3], 'duplicate')).toEqual({
      ok: false,
      problem: TRY_AGAIN,
    });
    expect(rowOf(sqlite, 2)).toEqual({ status: 'new', notes: 'Ask the dean first.' });
    expect([1, 3].map((id) => rowOf(sqlite, id))).toEqual([
      { status: 'new', notes: null },
      { status: 'new', notes: null },
    ]);
    expect(logged(sqlite)).toBe(0);
    sqlite.close();
  });

  it('moves nothing and logs nothing if one letter was moved by someone else', async () => {
    const { db, sqlite } = inbox(3);
    raceBeforeBatch(db, () =>
      sqlite.exec("update sumat_messages set status = 'shortlisted' where id = 2"),
    );
    expect(await triageMessages(db, EDITOR, [1, 2, 3], 'archived')).toEqual({
      ok: false,
      problem: TRY_AGAIN,
    });
    expect([1, 2, 3].map((id) => rowOf(sqlite, id).status)).toEqual(['new', 'shortlisted', 'new']);
    expect(logged(sqlite)).toBe(0);
    sqlite.close();
  });

  it('notices a letter someone else moved to the same place, and logs only its own moves', async () => {
    const { db, sqlite } = inbox(3);
    raceBeforeBatch(db, () =>
      sqlite.exec("update sumat_messages set status = 'archived' where id = 2"),
    );
    expect(await triageMessages(db, EDITOR, [1, 2, 3], 'archived')).toEqual({
      ok: false,
      problem: TRY_AGAIN,
    });
    expect([1, 2, 3].map((id) => rowOf(sqlite, id).status)).toEqual(['new', 'archived', 'new']);
    expect(logged(sqlite)).toBe(0);

    // Trying again sees the letter already in place, so its undo can't move that letter back.
    expect(await triageMessages(db, EDITOR, [1, 2, 3], 'archived')).toEqual({ ok: true });
    const undo = lastUndo(sqlite) as { before: Array<{ id: number }> };
    expect(undo.before.map((b) => b.id)).toEqual([1, 3]);
    sqlite.close();
  });

  it('notices notes saved on an archived letter that is being marked as a duplicate', async () => {
    const { db, sqlite } = inbox(2, 'archived');
    raceBeforeBatch(db, () =>
      sqlite.exec("update sumat_messages set notes = 'Ask the dean first.' where id = 2"),
    );
    expect(await triageMessages(db, EDITOR, [1, 2], 'duplicate')).toEqual({
      ok: false,
      problem: TRY_AGAIN,
    });
    expect([1, 2].map((id) => rowOf(sqlite, id).notes)).toEqual([null, 'Ask the dean first.']);
    expect(logged(sqlite)).toBe(0);
    sqlite.close();
  });

  it('throws a conflict, not a database error, when the plan is out of date', async () => {
    const { db, sqlite } = inbox(2);
    const plan = {
      status: 'archived' as const,
      changes: [
        { id: 1, from: 'new' as const },
        { id: 2, from: 'new' as const },
      ],
      skipped: 0,
    };
    sqlite.exec("update sumat_messages set status = 'shortlisted' where id = 1");
    await expect(saveTriage(db, plan, { ...LOG, editorId: 900 })).rejects.toThrow(TriageConflict);
    expect(rowOf(sqlite, 2).status).toBe('new');
    sqlite.close();
  });

  it('still reports a log that can’t be written as an error, not a conflict', async () => {
    const { db, sqlite } = inbox(1);
    const plan = {
      status: 'archived' as const,
      changes: [{ id: 1, from: 'new' as const }],
      skipped: 0,
    };
    const failure = saveTriage(db, plan, { ...LOG, editorId: 12345 });
    await expect(failure).rejects.toThrow();
    await expect(failure).rejects.not.toBeInstanceOf(TriageConflict);
    sqlite.close();
  });
});

describe('undoing a change', () => {
  it('puts each letter back where it was, not where the tab was', async () => {
    const { db, sqlite } = inbox(4);
    sqlite.exec("update sumat_messages set status = 'shortlisted' where id in (3, 4)");
    await triageMessages(db, EDITOR, [1, 2, 3, 4], 'archived');
    await applyUndo(db, lastUndo(sqlite), 900);
    expect([1, 2, 3, 4].map((id) => rowOf(sqlite, id).status)).toEqual([
      'new',
      'new',
      'shortlisted',
      'shortlisted',
    ]);
    sqlite.close();
  });

  it('brings back the notes a duplicate mark changed, and only those', async () => {
    const { db, sqlite } = inbox(2);
    sqlite.exec("update sumat_messages set notes = 'Ask the dean.' where id = 1");
    await triageMessages(db, EDITOR, [1, 2], 'duplicate');
    await applyUndo(db, lastUndo(sqlite), 900);
    expect(rowOf(sqlite, 1)).toEqual({ status: 'new', notes: 'Ask the dean.' });
    expect(rowOf(sqlite, 2)).toEqual({ status: 'new', notes: null });
    sqlite.close();
  });

  it('does not overwrite notes an editor wrote after the change', async () => {
    const { db, sqlite } = inbox(1);
    await triageMessages(db, EDITOR, [1], 'duplicate');
    sqlite.exec("update sumat_messages set notes = 'Actually keep this one.' where id = 1");
    await applyUndo(db, lastUndo(sqlite), 900);
    expect(rowOf(sqlite, 1)).toEqual({ status: 'new', notes: 'Actually keep this one.' });
    sqlite.close();
  });

  it('leaves letters that moved again since, and says when none can be put back', async () => {
    const { db, sqlite } = inbox(3);
    await triageMessages(db, EDITOR, [1, 2, 3], 'archived');
    const undo = lastUndo(sqlite);
    sqlite.exec("update sumat_messages set status = 'shortlisted' where id = 2");
    expect(await restoreMessages(db, undo as never)).toBe(2);
    expect(rowOf(sqlite, 2).status).toBe('shortlisted');
    expect([1, 3].map((id) => rowOf(sqlite, id).status)).toEqual(['new', 'new']);

    // A second Restore finds nothing left to move, so it can't undo anything twice.
    await expect(applyUndo(db, undo, 900)).rejects.toThrow('nothing to put back');
    expect([1, 3].map((id) => rowOf(sqlite, id).status)).toEqual(['new', 'new']);
    sqlite.close();
  });

  // A letter with no notes, one already marked and one with blank notes look alike to a
  // careless grouping, so each must come back exactly as it was, in whatever order.
  it.each([[[1, 2, 3]], [[3, 2, 1]], [[2, 1, 3]]])(
    'puts back each letter’s own notes, marking letters %j',
    async (order) => {
      const { db, sqlite } = inbox(3);
      sqlite.exec(`
      update sumat_messages set notes = '${DUPLICATE_NOTE}' where id = 2;
      update sumat_messages set notes = '' where id = 3`);
      await triageMessages(db, EDITOR, order, 'duplicate');
      expect([1, 2, 3].map((id) => rowOf(sqlite, id).notes)).toEqual([
        DUPLICATE_NOTE,
        DUPLICATE_NOTE,
        DUPLICATE_NOTE,
      ]);
      await applyUndo(db, lastUndo(sqlite), 900);
      expect([1, 2, 3].map((id) => rowOf(sqlite, id))).toEqual([
        { status: 'new', notes: null },
        { status: 'new', notes: DUPLICATE_NOTE },
        { status: 'new', notes: '' },
      ]);
      sqlite.close();
    },
  );

  it('still restores changes logged before letters were put back one by one', async () => {
    const { db, sqlite } = inbox(3);
    sqlite.exec("update sumat_messages set status = 'archived'");
    await applyUndo(db, { kind: 'messages', ids: [1, 3], status: 'shortlisted' }, 900);
    expect([1, 2, 3].map((id) => rowOf(sqlite, id).status)).toEqual([
      'shortlisted',
      'archived',
      'shortlisted',
    ]);
    sqlite.close();
  });
});

describe('publishing a letter', () => {
  // The migrations seed the sections, so section 1 exists.
  const letter = (slug = 'letter-1') => ({
    text: 'Fix the aircon',
    signature: 'Anonymous',
    sectionId: 1,
    slug,
    publishedAt: new Date(),
  });

  it('marks the message published together with the story', async () => {
    const { db, sqlite } = inbox(1);
    const storyId = await publishLetter(db, { id: 1 }, letter());
    expect(rowOf(sqlite, 1).status).toBe('published');
    expect(
      sqlite.prepare('select source_message_id as m from stories where id = ?').get(storyId),
    ).toEqual({ m: 1 });
    sqlite.close();
  });

  it('leaves the message as it was if the story can’t be saved', async () => {
    const { db, sqlite } = inbox(1);
    await publishLetter(db, { id: 1 }, letter());
    sqlite.exec("update sumat_messages set status = 'new' where id = 1");
    await expect(publishLetter(db, { id: 1 }, letter('letter-2'))).rejects.toThrow();
    expect(rowOf(sqlite, 1).status).toBe('new');
    sqlite.close();
  });
});
