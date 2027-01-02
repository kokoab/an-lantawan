import { and, eq, sql } from 'drizzle-orm';
import { projectFields } from '../../../core/newsroom-fields';
import type { ActionOf } from '../../../core/newsroom-rules';
import {
  NewsroomError,
  requirePermission,
  validateTicketFields,
} from '../../../core/newsroom-rules';
import type { Db } from '../../client';
import {
  newsroomPlans as plans,
  newsroomTickets as tickets,
  newsroomVersions as versions,
} from '../../schema';
import { activityInsert } from '../activity';
import type { SignedInEditor } from '../auth';
import { validateProjectEvents } from './newsroom-events';
import {
  activeProject,
  canReadPlanFiles,
  directory,
  explicitReviewers,
  validatePeople,
} from './newsroom-read';

const stale = () => new NewsroomError('This plan changed. Reload it before saving again.', 409);
export async function savePlan(db: Db, editor: SignedInEditor, command: ActionOf<'savePlan'>) {
  requirePermission(editor.permissions, 'plan');
  const { id, projectId, month, title, document, version } = command;
  const eventIds = [
    ...new Set(
      [
        ...document.rows.map((row) => row.eventId),
        ...(document.tabs ?? []).flatMap((tab) => tab.eventIds ?? []),
      ].filter((id) => id != null),
    ),
  ];
  const [, people] = await Promise.all([
    activeProject(db, projectId),
    directory(db),
    validateProjectEvents(db, projectId, eventIds),
  ]);
  const originals = new Map<string, { fileName?: string; fileUrl?: string }>();
  if (id) {
    const [plan] = await db
      .select({ version: plans.version, document: plans.document })
      .from(plans)
      .where(and(eq(plans.id, id), eq(plans.projectId, projectId)))
      .limit(1);
    if (!plan || version !== plan.version) throw stale();
    if (!canReadPlanFiles(editor) && Array.isArray(plan.document.rows)) {
      for (const row of plan.document.rows) originals.set(row.rowId, row);
    }
  } else if (version !== 0) throw stale();
  const rows = document.rows.map((row) => {
    const saved = originals.get(row.rowId);
    const result = { ...row };
    if (Array.isArray(row.reviewerIds))
      result.reviewerIds = explicitReviewers(people, row.reviewerIds);
    // Never blank out a hidden link during an unrelated autosave.
    if (saved?.fileUrl || saved?.fileName) {
      if (
        (row.fileUrl && row.fileUrl !== saved.fileUrl) ||
        (row.fileName && row.fileName !== saved.fileName)
      ) {
        throw new NewsroomError('Ask a ticket editor to replace that file.', 403);
      }
      result.fileUrl = saved.fileUrl;
      result.fileName = saved.fileName;
    }
    return result;
  });
  const fields = {
    projectId,
    month,
    title,
    document: { ...document, rows },
    personId: editor.id,
    version: version + 1,
    updatedAt: new Date().toISOString(),
  };
  // Event references live in JSON. Recheck them under the write lock so a
  // simultaneous deletion cannot leave a dangling group in a new plan.
  const current = eventIds.length
    ? {
        ...fields,
        version: sql<number>`CASE WHEN (SELECT count(*) FROM newsroom_project_events
      WHERE project_id=${projectId} AND id IN (SELECT value FROM json_each(${JSON.stringify(eventIds)})))
      =${eventIds.length} THEN ${fields.version} ELSE NULL END`,
      }
    : fields;
  const write = id
    ? db.update(plans).set(current).where(eq(plans.id, id))
    : db.insert(plans).values(current);
  // The unique (plan_id,version) history entry rolls back a simultaneous stale save.
  const [[saved]] = await db.batch([
    write.returning(),
    db.insert(versions).values({ ...fields, planId: id ?? sql`last_insert_rowid()` }),
    activityInsert(db, {
      editorId: editor.id,
      area: 'Newsroom',
      action: 'savePlan',
      entityType: 'plan',
      entityId: id,
      summary: `Saved ${title}, version ${fields.version}`,
    }),
  ]);
  return { id: saved.id, version: saved.version };
}

type Create = ActionOf<'createTickets'>;
type NewRow = Create['rows'][number] | ActionOf<'saveTicket'>;

/** One SQL statement allocates consecutive numbers under SQLite's write lock.
 * Expand bound JSON inside SQLite so a 50-row selection stays below D1's bind limit.
 * Plan change, tickets, events and grouped notifications commit in one D1 batch. */
export async function createWork(
  db: Db,
  editor: SignedInEditor,
  command: Create | ActionOf<'saveTicket'>,
) {
  requirePermission(editor.permissions, 'tickets');
  const bulk = command.action === 'createTickets';
  if (bulk) requirePermission(editor.permissions, 'plan');
  const { projectId } = command;
  const [project, people] = await Promise.all([activeProject(db, projectId), directory(db)]);
  const rows: NewRow[] = bulk ? command.rows : [command];
  const definitions = projectFields(project);
  const tasks = rows.map((row) => {
    if (row.stage === 'published' || (row.backlog && row.stage !== 'todo'))
      throw new NewsroomError('Start the ticket in an unpublished stage.');
    if (row.stage === 'ready') requirePermission(editor.permissions, 'workflow');
    if ('storyId' in row && row.storyId) requirePermission(editor.permissions, 'stories');
    validatePeople(people, [...row.assignees.map((a) => a.personId), ...row.reviewerIds]);
    return {
      ...row,
      reviewerIds: explicitReviewers(
        people,
        !bulk && command.useDefaultReviewers ? project.reviewerIds : row.reviewerIds,
      ),
    };
  });
  const now = new Date().toISOString();
  const prepare = (query: string, ...args: (string | number | null)[]) =>
    db.$client.prepare(query).bind(...args);
  const statements: D1PreparedStatement[] = [];
  const created = new Map<string, number>();
  if (bulk) {
    const [[plan], existing] = await db.batch([
      db
        .select()
        .from(plans)
        .where(and(eq(plans.id, command.planId), eq(plans.projectId, projectId)))
        .limit(1),
      db
        .select({ id: tickets.id, rowId: tickets.rowId })
        .from(tickets)
        .where(eq(tickets.planId, command.planId))
        .limit(5000),
    ]);
    if (!plan) throw stale();
    for (const { rowId, id } of existing) if (rowId) created.set(rowId, id);
    const prior = command.rows.map((row) => created.get(row.rowId));
    // A retry can acknowledge its own conversion, never a later edit. Otherwise
    // the client would autosave a stale document with a fresh version number.
    if (prior.every((id) => id !== undefined) && plan.version === command.version + 1)
      return { ids: prior, version: plan.version, createdTickets: Object.fromEntries(created) };
    if (prior.some(Boolean) || plan.version !== command.version) throw stale();
    const savedRows = plan.document.rows as {
      rowId: string;
      reviewerIds?: number[];
      eventId?: number | null;
    }[];
    // A previously opened plan can still have the old board in its local form.
    // Only persisted, individually selected additions should survive conversion.
    const saved = new Map(savedRows.map((r) => [r.rowId, r]));
    command.rows.forEach((row, index) => {
      const original = saved.get(row.rowId);
      if (!original) throw new NewsroomError('Save the selected rows in this plan first.');
      if (row.eventId === undefined) tasks[index].eventId = original.eventId;
      const extras = original.reviewerIds ?? project.reviewerIds;
      validatePeople(people, extras);
      tasks[index].reviewerIds = explicitReviewers(people, extras);
    });
    statements.push(
      prepare(
        'UPDATE newsroom_plans SET version = ?, updated_at = ?, person_id = ? WHERE id = ?',
        command.version + 1,
        now,
        editor.id,
        command.planId,
      ),
      prepare(
        `INSERT INTO newsroom_versions (plan_id,project_id,title,month,document,version,updated_at,person_id)
        SELECT id,project_id,title,month,document,version,updated_at,person_id FROM newsroom_plans WHERE id=?`,
        command.planId,
      ),
    );
  }
  // Replaying a completed batch returns the original IDs even if project
  // requirements changed since then. Validate only new work.
  for (const row of tasks) validateTicketFields(definitions, row);
  await validateProjectEvents(
    db,
    projectId,
    tasks.map((row) => row.eventId),
  );
  // Keep this range stable even as other requests submit work for this project.
  const range = `project_id = ? AND number > (SELECT max(number) FROM newsroom_tickets WHERE project_id = ?) - ?`;
  const args = [projectId, projectId, tasks.length];
  statements.push(
    prepare(
      `WITH counter AS MATERIALIZED (
        SELECT coalesce(max(number),0) AS n FROM newsroom_tickets WHERE project_id = ?
      )
      INSERT INTO newsroom_tickets
        (project_id,number,key,plan_id,row_id,title,type,requirements,requirements_rich,caption,stage,backlog,post_at,coverage_at,location,assignees,reviewer_ids,story_id,updated_at,
          event_id,event_date,event_end,output,tags,field_values)
      SELECT ?,n + j.key + 1,? || '-' || (n + j.key + 1),?,j.value->>'$.rowId',
        j.value->>'$.title',j.value->>'$.type',j.value->>'$.requirements',j.value->>'$.requirementsRich',coalesce(j.value->>'$.caption',''),
        j.value->>'$.stage',j.value->>'$.backlog',j.value->>'$.postAt',j.value->>'$.coverageAt',
        j.value->>'$.location',j.value->'$.assignees',j.value->'$.reviewerIds',j.value->>'$.storyId',?,
        j.value->>'$.eventId',j.value->>'$.eventDate',j.value->>'$.eventEnd',coalesce(j.value->>'$.output',''),
        coalesce(j.value->'$.tags','[]'),coalesce(j.value->'$.values','{}')
      FROM json_each(?) j CROSS JOIN counter`,
      projectId,
      projectId,
      project.prefix,
      bulk ? command.planId : null,
      now,
      JSON.stringify(tasks),
    ),
    prepare(
      `INSERT INTO newsroom_activity (ticket_id,person_id,kind,text,at)
      SELECT id,?,'created','created ' || key || '.',? FROM newsroom_tickets WHERE ${range}`,
      editor.id,
      now,
      ...args,
    ),
    prepare(
      `INSERT INTO newsroom_notifications (person_id,ticket_id,kind,text,at)
      SELECT recipient,min(id),'assignment',
        CASE WHEN count(*)=1 THEN 'You were assigned ' || min(key) || ' · ' || min(title)
          ELSE 'You were assigned ' || count(*) || ' tickets in ' || ? || '.' END,?
      FROM (SELECT DISTINCT t.id,t.key,t.title,a.value->>'$.personId' AS recipient
        FROM (SELECT * FROM newsroom_tickets WHERE ${range}) t JOIN json_each(t.assignees) a)
      GROUP BY recipient`,
      project.name,
      now,
      ...args,
    ),
    prepare(
      `INSERT INTO newsroom_notifications (person_id,ticket_id,kind,text,at)
      SELECT e.id,t.id,'review',t.key || ' is ready for review.',?
      FROM (SELECT * FROM newsroom_tickets WHERE ${range} AND stage='review') t
      JOIN editors e ON e.archived_at IS NULL AND (e.role_id=3 OR e.id IN (SELECT value FROM json_each(t.reviewer_ids)))`,
      now,
      ...args,
    ),
    prepare(`SELECT id FROM newsroom_tickets WHERE ${range} ORDER BY number`, ...args),
  );
  const result = await db.$client.batch<{ id: number }>(statements);
  const ids = result.at(-1)?.results.map((r) => r.id) ?? [];
  if (!bulk) return { id: ids[0], version: 1 };
  for (const [index, row] of command.rows.entries()) created.set(row.rowId, ids[index]);
  return { ids, version: command.version + 1, createdTickets: Object.fromEntries(created) };
}
