import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { Assignment, Logo, Permission, Project, Stage, Ticket } from '../../core/newsroom';
import type { FieldValue, ProjectField } from '../../core/newsroom-fields';
import { id } from './columns';
import { stories } from './publishing';
import { editors } from './site';

const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>().notNull();
const actor = () =>
  integer('person_id')
    .notNull()
    .references(() => editors.id);
const project = () =>
  integer('project_id')
    .notNull()
    .references(() => newsroomProjects.id);
const ticket = () =>
  integer('ticket_id')
    .notNull()
    .references(() => newsroomTickets.id);
const flag = (name: string) => integer(name, { mode: 'boolean' }).notNull().default(false);

export const newsroomRoles = sqliteTable('newsroom_roles', {
  id: id(),
  name: text('name').notNull().unique(),
  permissions: json<Permission[]>('permissions'),
  protected: flag('protected'),
});
export const newsroomProjects = sqliteTable(
  'newsroom_projects',
  {
    id: id(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    year: text('year').notNull(),
    logo: text('logo').$type<Logo>().notNull(),
    logoUrl: text('logo_url'),
    archived: flag('archived'),
    defaultTime: text('default_time').notNull(),
    ticketTypes: json<string[]>('ticket_types').default([]),
    fields: text('fields', { mode: 'json' }).$type<ProjectField[]>(),
    reminderTime: text('reminder_time').notNull().default('09:00'),
    defaultFolder: integer('default_folder', { mode: 'boolean' }).notNull().default(true),
    defaultDocument: flag('default_document'),
    memberIds: json<number[]>('member_ids'),
    reviewerIds: json<number[]>('reviewer_ids'),
    columns: json<Project['columns']>('columns'),
  },
  (t) => [uniqueIndex('newsroom_year_prefix').on(t.year, t.prefix)],
);

const planFields = () => ({
  projectId: project(),
  title: text('title').notNull(),
  month: text('month').notNull(),
  document: json<Record<string, unknown>>('document'),
  version: integer('version').notNull(),
  updatedAt: text('updated_at').notNull(),
  personId: actor(),
});
export const newsroomPlans = sqliteTable('newsroom_plans', { id: id(), ...planFields() }, (t) => [
  index('newsroom_plan_month').on(t.projectId, t.month),
  index('newsroom_plan_updated').on(t.updatedAt),
]);
export const newsroomVersions = sqliteTable(
  'newsroom_versions',
  {
    id: id(),
    planId: integer('plan_id')
      .notNull()
      .references(() => newsroomPlans.id),
    ...planFields(),
  },
  (t) => [uniqueIndex('newsroom_plan_version').on(t.planId, t.version)],
);

export const newsroomProjectEvents = sqliteTable(
  'newsroom_project_events',
  {
    id: id(),
    projectId: project(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    startDate: text('start_date'),
    endDate: text('end_date'),
    completed: flag('completed'),
    drivePendingUntil: integer('drive_pending_until'),
    driveFolderUrl: text('drive_folder_url'),
  },
  (t) => [index('newsroom_project_events_by_project').on(t.projectId, t.startDate)],
);

export const newsroomTickets = sqliteTable(
  'newsroom_tickets',
  {
    id: id(),
    projectId: project(),
    number: integer('number').notNull(),
    key: text('key').notNull(),
    planId: integer('plan_id').references(() => newsroomPlans.id),
    rowId: text('row_id'),
    title: text('title').notNull(),
    type: text('type').notNull(),
    output: text('output').notNull().default(''),
    tags: json<string[]>('tags').default([]),
    values: json<Record<string, FieldValue>>('field_values').default({}),
    eventId: integer('event_id').references(() => newsroomProjectEvents.id),
    eventDate: text('event_date'),
    eventEnd: text('event_end'),
    boardRank: real('board_rank'),
    requirementsRich: text('requirements_rich'),
    requirements: text('requirements').notNull(),
    caption: text('caption').notNull().default(''),
    stage: text('stage').$type<Stage>().notNull(),
    backlog: flag('backlog'),
    postAt: text('post_at'),
    coverageAt: text('coverage_at'),
    location: text('location').notNull(),
    assignees: json<Assignment[]>('assignees'),
    reviewerIds: json<number[]>('reviewer_ids'),
    version: integer('version').notNull().default(1),
    checks: json<Ticket['checks']>('checks').default([]),
    channels: json<string[]>('channels').default([]),
    facebookUrls: json<string[]>('facebook_urls').default([]),
    websiteUrl: text('website_url'),
    storyId: integer('story_id').references(() => stories.id, { onDelete: 'set null' }),
    driveFolderUrl: text('drive_folder_url'),
    publishedAt: text('published_at'),
    updatedAt: text('updated_at').notNull(),
    revision: integer('revision').notNull().default(1),
  },
  (t) => [
    uniqueIndex('newsroom_ticket_number').on(t.projectId, t.number),
    uniqueIndex('newsroom_plan_row').on(t.planId, t.rowId),
    index('newsroom_ticket_updated').on(t.updatedAt),
    index('newsroom_deadline').on(t.stage, t.postAt),
    index('newsroom_tickets_by_event').on(t.eventId, t.projectId, t.stage),
    index('newsroom_event_date').on(t.eventDate, t.stage),
  ],
);
export const newsroomFiles = sqliteTable(
  'newsroom_files',
  {
    id: id(),
    ticketId: ticket(),
    personId: actor(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    kind: text('kind').notNull(),
    previewUrl: text('preview_url'),
    at: text('at').notNull(),
  },
  (t) => [uniqueIndex('newsroom_file_link').on(t.ticketId, t.url)],
);
export const newsroomActivity = sqliteTable(
  'newsroom_activity',
  {
    id: id(),
    ticketId: ticket(),
    personId: actor(),
    kind: text('kind').notNull(),
    richText: text('rich_text'),
    imageIds: json<number[]>('image_ids').default([]),
    text: text('text').notNull(),
    at: text('at').notNull(),
  },
  (t) => [index('newsroom_ticket_activity').on(t.ticketId, t.id)],
);
export const newsroomNotifications = sqliteTable(
  'newsroom_notifications',
  {
    id: id(),
    personId: actor(),
    ticketId: integer('ticket_id').references(() => newsroomTickets.id),
    kind: text('kind').notNull(),
    text: text('text').notNull(),
    at: text('at').notNull(),
    read: flag('read'),
    dedupeKey: text('dedupe_key'),
    pushedAt: text('pushed_at'),
  },
  (t) => [
    uniqueIndex('newsroom_notification_dedupe').on(t.personId, t.dedupeKey),
    index('newsroom_inbox').on(t.personId, t.id),
    index('newsroom_push_queue').on(t.pushedAt, t.id),
  ],
);
export const newsroomSubscriptions = sqliteTable(
  'newsroom_subscriptions',
  {
    id: id(),
    personId: actor(),
    endpoint: text('endpoint').notNull().unique(),
    auth: text('auth').notNull(),
    p256dh: text('p256dh').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('newsroom_subscriber').on(t.personId)],
);
