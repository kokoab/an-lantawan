import { and, count, desc, eq, getTableColumns, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Plan, Project, Ticket, WorkspaceData } from '../../../core/newsroom';
import { stageNames } from '../../../core/newsroom';
import { defaultPreferences, NewsroomError, unique } from '../../../core/newsroom-rules';
import { schoolYearOf } from '../../../core/people';
import {
  canAccessDrive,
  fileActivity,
  visibleTicket,
} from '../../../lib/newsroom-integrations/access';
import type { Db } from '../../client';
import {
  editors,
  newsroomActivity as events,
  newsroomFiles as files,
  newsroomNotifications as inbox,
  newsroomPlans as plans,
  newsroomProjectEvents as projectEvents,
  newsroomProjects as projects,
  newsroomRoles as roles,
  sections,
  newsroomTickets as tickets,
  newsroomVersions as versions,
} from '../../schema';
import type { SignedInEditor } from '../auth';
import { liveStory } from '../live';

// Linking a draft alone is not a publication. A prior website handoff is shown
// only while readers can open the article, using its current canonical path.
export const liveWebsitePath = sql<string | null>`(
  select '/' || sections.slug || '/' || stories.slug
  from stories inner join sections on sections.id=stories.section_id
  where stories.id=newsroom_tickets.story_id and ${liveStory}
)`;
// Derive the board from active accounts. Only individually selected reviewers
// are stored on the ticket, so changing roles takes effect on the next request.
const effectiveReviewers = sql<number[]>`(
  select json_group_array(value) from (
    select id as value from editors where role_id=3 and archived_at is null
    union select value from json_each(newsroom_tickets.reviewer_ids)
  )
)`
  .mapWith(tickets.reviewerIds)
  .as('reviewer_ids');
const storedTicketFields = {
  ...getTableColumns(tickets),
  websiteUrl: sql<
    string | null
  >`case when ${tickets.websiteUrl} is not null then ${liveWebsitePath} end`.as('website_url'),
};

// Large editor documents belong to the detail endpoint, not every board refresh.
const cardFields = {
  ...storedTicketFields,
  requirementsRich: sql<
    string | null
  >`case when length(${tickets.requirementsRich}) <= 2048 then ${tickets.requirementsRich} end`.as(
    'requirements_rich',
  ),
  hasRichRequirements: sql`${tickets.requirementsRich} is not null`
    .mapWith(Boolean)
    .as('has_rich_requirements'),
};
// A file uploaded while composing a comment is private until the comment is saved.
export const visibleAttachment = sql`(newsroom_files.kind not in ('private-comment-image','drive-comment-image')
 or exists(select 1 from newsroom_activity a, json_each(a.image_ids) img
 where a.ticket_id=newsroom_files.ticket_id and img.value=newsroom_files.id))`;
const ticketFields = { ...storedTicketFields, reviewerIds: effectiveReviewers };

// Bulk reads resolve the board once for the whole page, rather than scanning
// editor accounts once for each ticket in an annual archive.
function includeBoard(
  rows: (typeof tickets.$inferSelect)[],
  people: { id: number; roleId: number }[],
) {
  const board = people.filter((p) => p.roleId === 3).map((p) => p.id);
  return rows.map((row) => ({ ...row, reviewerIds: unique([...board, ...row.reviewerIds]) }));
}

export function activeSectionNames(db: Db) {
  return db
    .select({ name: sections.name })
    .from(sections)
    .where(isNull(sections.archivedAt))
    .orderBy(sections.sort, sections.id);
}

export async function activeProject(db: Db, id: number) {
  const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) throw new NewsroomError('This project no longer exists.', 404);
  if (project.archived) throw new NewsroomError('Restore this project before changing it.', 409);
  return project;
}
export const directory = (db: Db) =>
  db
    .select({
      id: editors.id,
      name: editors.name,
      roleId: editors.roleId,
      avatarUrl: editors.avatarUrl,
      department: editors.department,
      position: editors.position,
    })
    .from(editors)
    .where(isNull(editors.archivedAt))
    .limit(2000);
export function reviewers(people: { id: number; roleId: number }[], extra: number[]) {
  return unique([...people.filter((p) => p.roleId === 3).map((p) => p.id), ...extra]);
}
export function explicitReviewers(people: { id: number; roleId: number }[], ids: number[]) {
  const board = new Set(people.filter((p) => p.roleId === 3).map((p) => p.id));
  return unique(ids.filter((id) => !board.has(id)));
}

export function validatePeople(people: { id: number }[], ids: number[]) {
  const active = new Set(people.map((p) => p.id));
  if (ids.some((id) => !active.has(id)))
    throw new NewsroomError('Choose people who still have access.');
}
export async function currentTicket(db: Db, id: number) {
  const [ticket] = await db.select(ticketFields).from(tickets).where(eq(tickets.id, id)).limit(1);
  if (!ticket) throw new NewsroomError('This ticket no longer exists.', 404);
  await activeProject(db, ticket.projectId);
  return ticket;
}
export async function getNewsroomTicket(db: Db, id: number): Promise<Ticket | null> {
  const [[ticket], links] = await db.batch([
    db.select(ticketFields).from(tickets).where(eq(tickets.id, id)).limit(1),
    db
      .select()
      .from(files)
      .where(and(visibleAttachment, eq(files.ticketId, id)))
      .orderBy(desc(files.id))
      .limit(500),
  ]);
  return ticket ? { ...ticket, files: links } : null;
}
export async function ticketHistory(db: Db, id: number, before?: number, editor?: SignedInEditor) {
  const history = db
    .select()
    .from(events)
    .where(and(eq(events.ticketId, id), before ? lt(events.id, before) : undefined))
    .orderBy(desc(events.id))
    .limit(100);
  if (!editor) return history;
  const [rows, [ticket]] = await db.batch([
    history,
    db
      .select({ assignees: tickets.assignees, reviewerIds: effectiveReviewers })
      .from(tickets)
      .where(eq(tickets.id, id))
      .limit(1),
  ]);
  const allowed = !!ticket && canAccessDrive(ticket, editor.id, editor.permissions);
  return rows.map((row) => fileActivity(row, allowed));
}

const linkFields = { id: tickets.id, planId: tickets.planId, rowId: tickets.rowId };
type Link = { id: number; planId: number | null; rowId: string | null };
function planLinks(rows: Link[]) {
  const index = new Map<number, Record<string, number>>();
  for (const row of rows) {
    if (!row.planId || !row.rowId) continue;
    const links = index.get(row.planId) ?? Object.create(null);
    links[row.rowId] = row.id;
    index.set(row.planId, links);
  }
  return index;
}
// A plan can carry files before a ticket exists, or older files that are no
// longer attached. Only editors with general file access see raw plan links.
// Assignees and reviewers get their authorized files through the ticket.
export function canReadPlanFiles(editor: SignedInEditor) {
  return editor.permissions.includes('tickets') || editor.permissions.includes('publish');
}
function visiblePlan<T extends Plan>(plan: T, editor: SignedInEditor): Plan {
  if (canReadPlanFiles(editor) || !Array.isArray(plan.document.rows)) return plan;
  const rows = plan.document.rows.map((row) => ({ ...row, fileName: '', fileUrl: '' }));
  return { ...plan, document: { ...plan.document, rows } };
}

export async function planHistory(
  db: Db,
  id: number,
  editor: SignedInEditor,
  before?: number,
): Promise<Plan[]> {
  const [history, links] = await db.batch([
    db
      .select()
      .from(versions)
      .where(and(eq(versions.planId, id), before ? lt(versions.version, before) : undefined))
      .orderBy(desc(versions.version))
      .limit(30),
    db.select(linkFields).from(tickets).where(eq(tickets.planId, id)).limit(5000),
  ]);
  const createdTickets = planLinks(links).get(id) ?? {};
  return history.map((row) => visiblePlan({ ...row, id: row.planId, createdTickets }, editor));
}

function dailyProject(year: string): Omit<Project, 'id'> {
  return {
    name: 'Daily AL',
    year,
    prefix: 'AL',
    logo: 'torch',
    archived: false,
    defaultTime: '18:00',
    memberIds: [],
    reviewerIds: [],
    columns: (Object.keys(stageNames) as (keyof typeof stageNames)[]).map((stage) => ({
      stage,
      name: stageNames[stage],
    })),
  };
}

/** One D1 round trip, independent of the number of tickets, plans and members. */
export async function newsroomSnapshot(
  db: Db,
  editor: SignedInEditor,
  now = new Date(),
): Promise<WorkspaceData> {
  const recentTickets = db
    .select({ id: tickets.id })
    .from(tickets)
    .orderBy(desc(tickets.updatedAt))
    .limit(2000);
  const recentPlans = db
    .select({ id: plans.id })
    .from(plans)
    .orderBy(desc(plans.updatedAt))
    .limit(100);
  const [
    projectRows,
    people,
    roleRows,
    storedRows,
    links,
    activity,
    planRows,
    converted,
    notifications,
    [account],
    totals,
    sectionRows,
    eventRows,
  ] = await db.batch([
    db.select().from(projects).orderBy(desc(projects.id)).limit(500),
    directory(db),
    db.select().from(roles).limit(300),
    db.select(cardFields).from(tickets).orderBy(desc(tickets.updatedAt)).limit(2000),
    db
      .select()
      .from(files)
      .where(and(visibleAttachment, inArray(files.ticketId, recentTickets)))
      .orderBy(desc(files.id))
      .limit(8000),
    db
      .select({ ...getTableColumns(events), richText: sql<null>`null`.as('rich_text') })
      .from(events)
      .orderBy(desc(events.id))
      .limit(500),
    db.select().from(plans).orderBy(desc(plans.updatedAt)).limit(100),
    db.select(linkFields).from(tickets).where(inArray(tickets.planId, recentPlans)).limit(10000),
    db
      .select({
        id: inbox.id,
        kind: inbox.kind,
        ticketId: inbox.ticketId,
        at: inbox.at,
        text: inbox.text,
        read: inbox.read,
      })
      .from(inbox)
      .where(eq(inbox.personId, editor.id))
      .orderBy(desc(inbox.id))
      .limit(300),
    db
      .select({ preferences: editors.preferences })
      .from(editors)
      .where(eq(editors.id, editor.id))
      .limit(1),
    db
      .select({ projectId: tickets.projectId, total: count() })
      .from(tickets)
      .groupBy(tickets.projectId)
      .limit(500),
    activeSectionNames(db),
    db
      .select({
        id: projectEvents.id,
        projectId: projectEvents.projectId,
        name: projectEvents.name,
        description: projectEvents.description,
        startDate: projectEvents.startDate,
        endDate: projectEvents.endDate,
        completed: projectEvents.completed,
        driveFolderUrl: projectEvents.driveFolderUrl,
        ticketCount: count(tickets.id),
        publishedCount:
          sql<number>`sum(case when ${tickets.stage} = 'published' then 1 else 0 end)`.mapWith(
            Number,
          ),
      })
      .from(projectEvents)
      .leftJoin(
        tickets,
        and(eq(tickets.eventId, projectEvents.id), eq(tickets.projectId, projectEvents.projectId)),
      )
      .where(
        inArray(
          projectEvents.projectId,
          db.select({ id: projects.id }).from(projects).orderBy(desc(projects.id)).limit(500),
        ),
      )
      .groupBy(projectEvents.id)
      .orderBy(desc(projectEvents.startDate), desc(projectEvents.id)),
  ]);
  const year = schoolYearOf(now);
  if (!projectRows.some((p) => p.year === year && p.prefix === 'AL')) {
    const [daily] = await db
      .insert(projects)
      .values(dailyProject(year))
      .onConflictDoNothing()
      .returning();
    if (daily) projectRows.unshift(daily);
    else {
      const [existing] = await db
        .select()
        .from(projects)
        .where(and(eq(projects.year, year), eq(projects.prefix, 'AL')))
        .limit(1);
      if (existing) projectRows.unshift(existing);
    }
  }
  const me = people.find((p) => p.id === editor.id);
  if (!me) throw new NewsroomError('Sign in again to open your workspace.', 401);
  const ticketRows = includeBoard(storedRows, people);
  const missing = new Map(totals.map((t) => [t.projectId, t.total]));
  for (const t of ticketRows) missing.set(t.projectId, (missing.get(t.projectId) ?? 0) - 1);
  const byPlan = planLinks(converted);
  const readable = new Set(
    ticketRows.filter((t) => canAccessDrive(t, editor.id, editor.permissions)).map((t) => t.id),
  );
  return {
    sectionNames: unique(sectionRows.map((s) => s.name)),
    projectEvents: canReadPlanFiles(editor)
      ? eventRows
      : eventRows.map((event) => ({ ...event, driveFolderUrl: null })),
    incompleteProjectIds: [...missing].filter(([, remaining]) => remaining > 0).map(([id]) => id),
    me,
    permissions: editor.permissions,
    people,
    preferences: account?.preferences ?? defaultPreferences,
    roles: editor.permissions.includes('roles')
      ? roleRows
      : roleRows.map((role) => ({ ...role, permissions: [] })),
    projects: projectRows.map((p) => ({ ...p, reviewerIds: reviewers(people, p.reviewerIds) })),
    tickets: withFiles(ticketRows, links).map((ticket) => visibleTicket(ticket, editor)),
    activity: activity.map((event) => fileActivity(event, readable.has(event.ticketId))),
    plans: planRows.map((p) =>
      visiblePlan({ ...p, createdTickets: byPlan.get(p.id) ?? {} }, editor),
    ),
    notifications,
  };
}

function withFiles(
  rows: (typeof tickets.$inferSelect)[],
  links: (typeof files.$inferSelect)[],
): Ticket[] {
  const byTicket = new Map<number, typeof links>();
  for (const file of links) {
    const group = byTicket.get(file.ticketId) ?? [];
    group.push(file);
    byTicket.set(file.ticketId, group);
  }
  return rows.map((t) => ({ ...t, files: byTicket.get(t.id) ?? [] }));
}

export async function projectTickets(db: Db, id: number, before?: number) {
  const where = and(eq(tickets.projectId, id), before ? lt(tickets.number, before) : undefined);
  const keys = db
    .select({ id: tickets.id })
    .from(tickets)
    .where(where)
    .orderBy(desc(tickets.number))
    .limit(500);
  const [rows, links, board] = await db.batch([
    db.select(cardFields).from(tickets).where(where).orderBy(desc(tickets.number)).limit(501),
    db
      .select()
      .from(files)
      .where(and(visibleAttachment, inArray(files.ticketId, keys)))
      .orderBy(desc(files.id))
      .limit(8000),
    db
      .select({ id: editors.id, roleId: editors.roleId })
      .from(editors)
      .where(and(isNull(editors.archivedAt), eq(editors.roleId, 3)))
      .limit(2000),
  ]);
  return {
    tickets: withFiles(includeBoard(rows.slice(0, 500), board), links),
    next: rows.length > 500 ? rows[499].number : null,
  };
}

export async function projectPlans(db: Db, id: number, editor: SignedInEditor): Promise<Plan[]> {
  const [rows, links] = await db.batch([
    db.select().from(plans).where(eq(plans.projectId, id)).orderBy(desc(plans.month)).limit(100),
    db.select(linkFields).from(tickets).where(eq(tickets.projectId, id)).limit(10000),
  ]);
  const byPlan = planLinks(links);
  return rows.map((row) =>
    visiblePlan({ ...row, createdTickets: byPlan.get(row.id) ?? {} }, editor),
  );
}
