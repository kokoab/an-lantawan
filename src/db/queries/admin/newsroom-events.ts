import { and, count, eq, isNull, sql } from 'drizzle-orm';
import {
  type ActionOf,
  NewsroomError,
  requirePermission,
  secureUrl,
} from '../../../core/newsroom-rules';
import { canEditTicketFiles } from '../../../lib/newsroom-integrations/access';
import type { Db } from '../../client';
import { newsroomProjectEvents as events, newsroomTickets as tickets } from '../../schema';
import type { SignedInEditor } from '../auth';
import { activeProject, currentTicket } from './newsroom-read';

const eventInProject = (projectId: number, eventId: number) =>
  and(eq(events.projectId, projectId), eq(events.id, eventId));

export async function currentEvent(db: Db, projectId: number, eventId: number) {
  await activeProject(db, projectId);
  const [event] = await db.select().from(events).where(eventInProject(projectId, eventId)).limit(1);
  if (!event) throw new NewsroomError('Choose an event in this project.', 404);
  return event;
}

type EventDetails = NonNullable<ActionOf<'saveEvent'>['previous']>;

/** Compare the editor’s original values under the write lock. A Drive folder
 * can be attached concurrently without changing any of these five fields. */
export async function updateEvent(
  db: Db,
  editor: SignedInEditor,
  projectId: number,
  id: number,
  previous: EventDetails,
  next: EventDetails,
) {
  const client = db.$client;
  const values = (event: EventDetails) => [
    event.name,
    event.description,
    event.startDate,
    event.endDate,
    Number(event.completed),
  ];
  const [write] = await client.batch([
    client
      .prepare(`UPDATE newsroom_project_events
      SET name=?, description=?, start_date=?, end_date=?, completed=?
      WHERE id=? AND project_id=? AND name=? AND description=?
        AND start_date IS ? AND end_date IS ? AND completed=?
        AND EXISTS (SELECT 1 FROM newsroom_projects WHERE id=? AND archived=0)`)
      .bind(...values(next), id, projectId, ...values(previous), projectId),
    client
      .prepare(`INSERT INTO activity_log(editor_id,area,action,entity_type,entity_id,summary)
      SELECT ?, 'Newsroom', 'saveEvent', 'event', ?, ? WHERE changes()=1`)
      .bind(editor.id, id, `Saved event ${next.name}`),
  ]);
  if (write.meta.changes !== 1)
    throw new NewsroomError('This event changed. Reload it before saving again.', 409);
  return { id };
}

// Build the next version from the live document under the deletion's write lock.
// Keep unknown fields, notes, links, archived tabs and legacy plans without tabs.
// SQLite can drop the JSON type across a subquery, so mark each aggregate as JSON at insertion.
const detachFromPlans = `WITH target(eid) AS (VALUES (?)),
  affected AS (
    SELECT p.*, eid, json_set(p.document, '$.rows', json((
      SELECT json_group_array(json(CASE WHEN r.value->>'$.eventId'=eid
        THEN json_remove(r.value, '$.eventId') ELSE r.value END))
      FROM json_each(p.document, '$.rows') r
    ))) AS cleaned
    FROM newsroom_plans p, target
    WHERE changes()=1 AND p.project_id=? AND (
      EXISTS (SELECT 1 FROM json_each(p.document,'$.rows') r WHERE r.value->>'$.eventId'=eid)
      OR EXISTS (SELECT 1 FROM json_each(p.document,'$.tabs') t, json_each(t.value,'$.eventIds') e
        WHERE e.value=eid)
    )
  )
  INSERT INTO newsroom_versions (plan_id,project_id,title,month,document,version,updated_at,person_id)
  SELECT id,project_id,title,month,
    CASE WHEN json_type(cleaned,'$.tabs') IS NULL THEN cleaned ELSE
      json_set(cleaned,'$.tabs',json((
        SELECT json_group_array(json(CASE
          WHEN e.key IS NULL THEN t.value
          WHEN e.key < t.value->>'$.standaloneIndex' THEN
            json_set(json_remove(t.value,'$.eventIds['||e.key||']'),
              '$.standaloneIndex',(t.value->>'$.standaloneIndex')-1)
          ELSE json_remove(t.value,'$.eventIds['||e.key||']') END))
        FROM json_each(cleaned,'$.tabs') t
        LEFT JOIN json_each(t.value,'$.eventIds') e ON e.value=eid
      ))) END,
    version+1,?,? FROM affected`;

export async function deleteProjectEvent(
  db: Db,
  editor: SignedInEditor,
  command: ActionOf<'deleteEvent'>,
) {
  requirePermission(editor.permissions, 'tickets');
  requirePermission(editor.permissions, 'plan');
  const { id, projectId, previous } = command;
  const event = await currentEvent(db, projectId, id);
  const now = Date.now();
  if ((event.drivePendingUntil ?? 0) >= now)
    throw new NewsroomError(
      'Wait for Google Drive to finish creating the folder, then try again.',
      409,
    );
  const at = new Date(now).toISOString();
  const client = db.$client;
  const guard = `id=? AND project_id=? AND name=? AND description=? AND start_date IS ?
    AND end_date IS ? AND completed=? AND coalesce(drive_pending_until,0) < ?
    AND EXISTS (SELECT 1 FROM newsroom_projects WHERE id=? AND archived=0)`;
  const values = [
    id,
    projectId,
    previous.name,
    previous.description,
    previous.startDate,
    previous.endDate,
    Number(previous.completed),
    now,
    projectId,
  ];
  // Both writes have the same guard. The audit and version inserts depend on
  // changes() from the preceding statement, so a stale confirmation does nothing.
  const [, deleted, , , plans] = await client.batch<{ id: number }>([
    client
      .prepare(`UPDATE newsroom_tickets SET event_id=NULL, revision=revision+1, updated_at=?
      WHERE project_id=? AND event_id=? AND EXISTS (SELECT 1 FROM newsroom_project_events WHERE ${guard})`)
      .bind(at, projectId, id, ...values),
    client.prepare(`DELETE FROM newsroom_project_events WHERE ${guard}`).bind(...values),
    client
      .prepare(`INSERT INTO activity_log(editor_id,area,action,entity_type,entity_id,summary)
      SELECT ?, 'Newsroom','deleteEvent','event',?,? WHERE changes()=1`)
      .bind(editor.id, id, `Deleted event ${previous.name}`),
    client.prepare(detachFromPlans).bind(id, projectId, at, editor.id),
    client
      .prepare(`UPDATE newsroom_plans AS p
      SET document=v.document, version=v.version, updated_at=v.updated_at, person_id=v.person_id
      FROM newsroom_versions v WHERE v.plan_id=p.id AND v.version=p.version+1 AND p.project_id=?
        AND v.updated_at=? AND v.person_id=? AND changes()>0 RETURNING id`)
      .bind(projectId, at, editor.id),
  ]);
  if (deleted.meta.changes !== 1)
    throw new NewsroomError('This event changed. Reload it before deleting it.', 409);
  return { id, ids: plans.results.map((row) => row.id) };
}

/** One bound JSON array keeps large plans under D1’s parameter limit. */
export async function validateProjectEvents(
  db: Db,
  projectId: number,
  ids: (number | null | undefined)[],
) {
  const selected = new Set(ids.filter((id) => id != null));
  if (!selected.size) return;
  const [{ total }] = await db
    .select({ total: count() })
    .from(events)
    .where(
      and(
        eq(events.projectId, projectId),
        sql`${events.id} in (select value from json_each(${JSON.stringify([...selected])}))`,
      ),
    );
  if (total !== selected.size) throw new NewsroomError('Choose events in this project.');
}

/** Called only for a folder verified by the Drive integration, never from a generic event edit. */
export async function setEventDriveFolder(
  db: Db,
  editor: SignedInEditor,
  projectId: number,
  eventId: number,
  url: string,
  ticketId?: number,
) {
  if (!ticketId) requirePermission(editor.permissions, 'tickets');
  const ticket = ticketId ? await currentTicket(db, ticketId) : null;
  if (
    ticket &&
    (ticket.projectId !== projectId ||
      ticket.eventId !== eventId ||
      !canEditTicketFiles(ticket, editor.id, editor.permissions))
  )
    throw new NewsroomError('Choose an editable ticket in this event.', 403);
  if (
    !secureUrl.safeParse(url).success ||
    !/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/.test(url)
  )
    throw new NewsroomError('Choose a Google Drive folder.');
  const event = await currentEvent(db, projectId, eventId);
  if (event.driveFolderUrl === url) return { id: eventId };
  if (!event.driveFolderUrl) {
    // Recheck membership and revision if a ticket grant authorized this operation.
    const [updated] = await db
      .update(events)
      .set({ driveFolderUrl: url })
      .where(
        and(
          eventInProject(projectId, eventId),
          isNull(events.driveFolderUrl),
          ticket
            ? sql`exists (select 1 from ${tickets} where id = ${ticket.id}
        and event_id = ${eventId} and revision = ${ticket.revision})`
            : undefined,
        ),
      )
      .returning({ id: events.id });
    if (updated) return updated;
    if ((await currentEvent(db, projectId, eventId)).driveFolderUrl === url) return { id: eventId };
  }
  throw new NewsroomError('The event or its folder changed. Reload and try again.', 409);
}

// Google Drive searches are not atomic with creation. Reserve the first folder
// across worker instances, expiring the reservation if the worker is interrupted.
export async function reserveEventFolder(
  db: Db,
  projectId: number,
  eventId: number,
  previous?: string,
) {
  const now = Date.now();
  const expires = now + 120_000;
  const [claim] = await db
    .update(events)
    .set({ drivePendingUntil: expires })
    .where(
      and(
        eventInProject(projectId, eventId),
        previous ? eq(events.driveFolderUrl, previous) : isNull(events.driveFolderUrl),
        sql`coalesce(${events.drivePendingUntil}, 0) < ${now}`,
      ),
    )
    .returning({ id: events.id });
  if (!claim) return null;
  return () =>
    db
      .update(events)
      .set({ drivePendingUntil: null })
      .where(and(eventInProject(projectId, eventId), eq(events.drivePendingUntil, expires)))
      .run();
}

export async function recoverEventFolder(
  db: Db,
  editor: SignedInEditor,
  projectId: number,
  id: number,
  previous: string,
  url: string,
) {
  requirePermission(editor.permissions, 'tickets');
  const [write] = await db.$client.batch([
    db.$client
      .prepare(`UPDATE newsroom_project_events SET drive_folder_url=?
      WHERE project_id=? AND id=? AND drive_folder_url=? AND EXISTS
      (SELECT 1 FROM newsroom_projects WHERE id=? AND archived=0)`)
      .bind(url, projectId, id, previous, projectId),
    db.$client
      .prepare(`INSERT INTO activity_log(editor_id,area,action,entity_type,entity_id,summary)
      SELECT ?, 'Newsroom', 'recoverEventFolder', 'event', ?, 'Updated the event Drive folder' WHERE changes()=1`)
      .bind(editor.id, id),
  ]);
  if (write.meta.changes !== 1)
    throw new NewsroomError('This event changed. Reload it before trying again.', 409);
}
