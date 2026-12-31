import { and, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../client';
import { activityLog } from '../schema';

export interface Activity {
  editorId: number | null;
  /** The staff member who was editing. */
  personId?: number | null;
  /** Stories, Home, Sumat, Sportsfest, Print issues, Staff or Site settings. */
  area?: string | null;
  /** How to undo this change, if it can be undone. */
  undo?: unknown;
  action: string;
  entityType: string;
  entityId?: number | null;
  summary: string;
}

/** The insert for one activity entry, not yet run: batch it with the change it records. */
export function activityInsert(db: Db, a: Activity) {
  return db.insert(activityLog).values({
    ...a,
    entityId: a.entityId ?? null,
    personId: a.personId ?? null,
    area: a.area ?? null,
    undo: a.undo ?? null,
  });
}

export async function logActivity(db: Db, a: Activity) {
  await activityInsert(db, a);
}

/**
 * Takes a change's undo so only one request can use it. False means another request took it
 * first. If applying it then fails, put it back with `returnUndo`.
 */
export async function claimUndo(db: Db, id: number) {
  const taken = await db
    .update(activityLog)
    .set({ undo: null })
    .where(and(eq(activityLog.id, id), isNotNull(activityLog.undo)))
    .returning({ id: activityLog.id });
  return taken.length > 0;
}

export async function returnUndo(db: Db, id: number, undo: unknown) {
  await db.update(activityLog).set({ undo }).where(eq(activityLog.id, id));
}
