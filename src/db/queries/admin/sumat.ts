import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { type Doc, emptyDoc } from '../../../core/content/doc';
import type { InboxCursor } from '../../../core/sumat/cursor';
import {
  type LegacyMessagesUndo,
  MAX_BULK,
  type MessagesUndo,
  type TriagePlan,
  type TriageRow,
  undoOf,
} from '../../../core/sumat/triage';
import { type Query, runBatch } from '../../batch';
import type { Db } from '../../client';
import { sections, stories, sumatMessages, sumatPrompts } from '../../schema';
import { type Activity, activityInsert } from '../activity';

export type MessageStatus = (typeof sumatMessages.$inferSelect)['status'];

/** The tabs that show how many letters they hold. Archived grows without end, so it isn't counted. */
const COUNTED: MessageStatus[] = ['new', 'shortlisted', 'published'];

/**
 * One page of an inbox tab, newest first, starting at a cursor, with how many letters the
 * tabs hold. It reads one letter past the page to know whether another page lies beyond.
 * Neither counts the archive nor skips rows, so every page costs the same however deep.
 */
export async function listMessages(
  db: Db,
  {
    status,
    cursor,
    perPage,
  }: { status: MessageStatus; cursor: InboxCursor | null; perPage: number },
) {
  const back = cursor?.dir === 'after';
  const edge = cursor
    ? sql`(${sumatMessages.receivedAt}, ${sumatMessages.id}) ${back ? sql`>` : sql`<`} (${cursor.at}, ${cursor.id})`
    : undefined;
  const [counts, found] = await Promise.all([
    db
      .select({ status: sumatMessages.status, n: count() })
      .from(sumatMessages)
      .where(inArray(sumatMessages.status, COUNTED))
      .groupBy(sumatMessages.status),
    db
      .select()
      .from(sumatMessages)
      .where(and(eq(sumatMessages.status, status), edge))
      .orderBy(
        ...(back
          ? [asc(sumatMessages.receivedAt), asc(sumatMessages.id)]
          : [desc(sumatMessages.receivedAt), desc(sumatMessages.id)]),
      )
      .limit(perPage + 1),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Partial<
    Record<MessageStatus, number>
  >;
  const rows = found.slice(0, perPage);
  if (back) rows.reverse();
  const more = found.length > perPage;
  // Going to a page means letters lie on the side it came from.
  return {
    rows,
    counts: byStatus,
    hasNewer: back ? more : cursor !== null,
    hasOlder: back ? true : more,
  };
}

export async function getMessage(db: Db, id: number) {
  const [message] = await db.select().from(sumatMessages).where(eq(sumatMessages.id, id)).limit(1);
  if (!message) return null;
  const [letter] = await db
    .select({
      id: stories.id,
      status: stories.status,
      slug: stories.slug,
      sectionSlug: sections.slug,
    })
    .from(stories)
    .innerJoin(sections, eq(sections.id, stories.sectionId))
    .where(eq(stories.sourceMessageId, id))
    .limit(1);
  return { ...message, letter: letter ?? null };
}

export async function setMessageNotes(db: Db, id: number, notes: string | null) {
  await db.update(sumatMessages).set({ notes }).where(eq(sumatMessages.id, id));
}

/** The letters a change is about to touch, as they are now. At most one page of them. */
export async function messagesForTriage(db: Db, ids: number[]): Promise<TriageRow[]> {
  if (ids.length > MAX_BULK) throw new RangeError(`Change at most ${MAX_BULK} letters at once.`);
  if (!ids.length) return [];
  return db
    .select({ id: sumatMessages.id, status: sumatMessages.status, notes: sumatMessages.notes })
    .from(sumatMessages)
    .where(inArray(sumatMessages.id, ids));
}

type TriageLog = Omit<Activity, 'undo'>;

/** Letters changed between reading them and saving: nothing was moved or logged. */
export class TriageConflict extends Error {
  constructor() {
    super('Those letters changed while you were working.');
  }
}

const errorText = (e: unknown): string =>
  e instanceof Error ? `${e.message} ${errorText(e.cause)}` : '';

/**
 * Moves the letters of a plan and writes its activity entry, with the undo, in one batch.
 * Every move checks its own letter in the same statement: if the letter is not exactly as it
 * was read (same status, and same notes when the change writes them) its status becomes null,
 * which the table refuses, so the whole batch rolls back and this throws `TriageConflict`.
 * That also catches someone else having moved the letter to the same place, so the log and its
 * undo only ever list letters this change moved, and nobody's newer edit is overwritten.
 */
export async function saveTriage(db: Db, plan: TriagePlan, log: TriageLog) {
  if (!plan.changes.length) return;
  const moves = plan.changes.map((c) => {
    const asRead = and(
      eq(sumatMessages.status, c.from),
      c.notes
        ? c.notes.was === null
          ? isNull(sumatMessages.notes)
          : eq(sumatMessages.notes, c.notes.was)
        : undefined,
    );
    return db
      .update(sumatMessages)
      .set({
        status: sql`case when ${asRead} then ${plan.status} else null end`,
        ...(c.notes ? { notes: c.notes.now } : {}),
      })
      .where(eq(sumatMessages.id, c.id));
  });
  try {
    await runBatch(db, [...moves, activityInsert(db, { ...log, undo: undoOf(plan) })]);
  } catch (e) {
    if (/NOT NULL constraint failed: sumat_messages\.status/.test(errorText(e)))
      throw new TriageConflict();
    throw e;
  }
}

/**
 * Puts letters back as an undo record says, in one batch, and returns how many it moved.
 * A letter that has been moved again since the change stays where it is, and notes are put
 * back only if nobody has edited them since.
 */
export async function restoreMessages(db: Db, undo: MessagesUndo | LegacyMessagesUndo) {
  const moves: Query[] = [];
  if ('before' in undo) {
    for (const b of undo.before) {
      const notes = sumatMessages.notes;
      moves.push(
        db
          .update(sumatMessages)
          .set(
            b.notes
              ? {
                  status: b.status,
                  notes: sql`case when ${notes} is ${b.notes.now} then ${b.notes.was} else ${notes} end`,
                }
              : { status: b.status },
          )
          .where(and(eq(sumatMessages.id, b.id), eq(sumatMessages.status, undo.now)))
          .returning({ id: sumatMessages.id }),
      );
    }
  } else {
    for (let i = 0; i < undo.ids.length; i += MAX_BULK) {
      moves.push(
        db
          .update(sumatMessages)
          .set({ status: undo.status })
          .where(inArray(sumatMessages.id, undo.ids.slice(i, i + MAX_BULK)))
          .returning({ id: sumatMessages.id }),
      );
    }
  }
  if (!moves.length) return 0;
  const results = await db.batch(moves as [Query, ...Query[]]);
  return results.reduce((n, rows) => n + (rows as unknown[]).length, 0);
}

/** Opens Sumat again with the newest prompt, or with a new one. */
export async function openSumat(db: Db, text: string) {
  const [latest] = await db
    .select()
    .from(sumatPrompts)
    .orderBy(desc(sumatPrompts.opensAt), desc(sumatPrompts.id))
    .limit(1);
  if (latest && latest.text === text) {
    await db
      .update(sumatPrompts)
      .set({ closesAt: null, opensAt: sql`min(${sumatPrompts.opensAt}, unixepoch())` })
      .where(eq(sumatPrompts.id, latest.id));
  } else {
    await createPrompt(db, { text, opensAt: new Date(), closesAt: null });
  }
}

/** Publishes a message as a letter: a story of kind "letter" linked back to the message. */
export async function publishLetter(
  db: Db,
  message: { id: number },
  letter: {
    text: string;
    signature: string;
    sectionId: number;
    slug: string;
    publishedAt: Date;
    body?: Doc;
  },
) {
  const [[story]] = await db.batch([
    db
      .insert(stories)
      .values({
        kind: 'letter',
        status: letter.publishedAt > new Date() ? 'scheduled' : 'published',
        sectionId: letter.sectionId,
        title: letter.text,
        slug: letter.slug,
        dek: letter.signature,
        body: letter.body ?? emptyDoc(),
        publishedAt: letter.publishedAt,
        sourceMessageId: message.id,
      })
      .returning({ id: stories.id }),
    db.update(sumatMessages).set({ status: 'published' }).where(eq(sumatMessages.id, message.id)),
  ]);
  return story.id;
}

export async function listPrompts(db: Db) {
  const [prompts, counts] = await Promise.all([
    db.select().from(sumatPrompts).orderBy(desc(sumatPrompts.opensAt), desc(sumatPrompts.id)),
    db
      .select({ promptId: sumatMessages.promptId, n: count() })
      .from(sumatMessages)
      .groupBy(sumatMessages.promptId),
  ]);
  const byId = new Map(counts.map((c) => [c.promptId, c.n]));
  return prompts.map((p) => ({ ...p, messages: byId.get(p.id) ?? 0 }));
}

export async function createPrompt(
  db: Db,
  p: { text: string; opensAt: Date; closesAt: Date | null },
) {
  const [row] = await db.insert(sumatPrompts).values(p).returning({ id: sumatPrompts.id });
  return row.id;
}

export async function updatePrompt(
  db: Db,
  id: number,
  p: { text: string; opensAt: Date; closesAt: Date | null },
) {
  await db.update(sumatPrompts).set(p).where(eq(sumatPrompts.id, id));
}

/** Closes every open prompt now, which closes Sumat. */
export async function closeOpenPrompts(db: Db) {
  await runBatch(db, [
    db
      .update(sumatPrompts)
      .set({ closesAt: sql`(unixepoch())` })
      .where(
        and(
          sql`${sumatPrompts.opensAt} <= unixepoch()`,
          sql`(${sumatPrompts.closesAt} is null or ${sumatPrompts.closesAt} > unixepoch())`,
        ),
      ),
  ]);
}
