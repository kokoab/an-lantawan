import { z } from 'zod';
import type { NotificationPreferences, Permission, Stage } from './newsroom';
import { type FieldRow, fieldError, fieldKinds, projectFields } from './newsroom-fields';
import { administration, publishing } from './newsroom-navigation';

export const publicationAccount = 'anlantawan@lnu.edu.ph';
export const defaultPreferences: NotificationPreferences = {
  push: false,
  assignments: true,
  reviews: true,
  mentions: true,
  reminders: true,
  reminderHours: 24,
};

/** The account that signed in is the sole authority. A byline is never a grant. */
export function canOpenAdmin(
  path: string,
  method: string,
  permissions: Permission[],
  roleId?: number,
): boolean {
  const has = (permission: Permission) => permissions.includes(permission);
  if (path === '/admin/connections' || path === '/admin/requests') return roleId === 1;
  if (['/admin', '/admin/register', '/admin/signin', '/admin/denied', '/admin/who'].includes(path))
    return true;
  const read = method === 'GET' || method === 'HEAD';
  if (path === '/api/admin/newsroom') return true;
  if (path.startsWith('/api/admin/newsroom/')) {
    const route = path.slice('/api/admin/newsroom/'.length);
    if (route === 'logo') return read || has('projects');
    if (route === 'website') return has('publish') && has('stories');
    if (route === 'facebook') return has('publish');
    if (route === 'connections') return read && has('publish');
    return [
      'history',
      'drive',
      'images',
      'push',
      'subscriptions',
      'notifications',
      'integrations',
    ].includes(route);
  }
  const page = path.replace(/^\/api\/admin\//, '/admin/');
  if (page === '/admin/pdf' || page === '/admin/pdf-preview') return has('print') && has('media');
  if (
    page.startsWith('/admin/stories/') &&
    (/\/(publish|state)$/.test(page) || (!read && page.endsWith('/versions')))
  )
    return has('stories') && has('publish');
  return [...publishing, ...administration].some(
    ([permission, , , href]) => (page === href || page.startsWith(`${href}/`)) && has(permission),
  );
}

export function canMoveTicket(
  permissions: Permission[],
  assigned: boolean,
  from: Stage,
  to: Stage,
) {
  if (to === 'published' || from === 'published') return false;
  if (permissions.includes('workflow')) return true;
  return from === 'todo' && to === 'review' && (assigned || permissions.includes('tickets'));
}
export class NewsroomError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
export function requirePermission(permissions: Permission[], permission: Permission) {
  if (!permissions.includes(permission))
    throw new NewsroomError('Your role cannot make that change.', 403);
}
export const unique = <T>(list: T[]) => [...new Set(list)];
const id = z.number().int().positive();
const ids = z.array(id).max(300).transform(unique);
const label = (max: number) => z.string().trim().min(1).max(max);
const instant = z.iso.datetime().nullable();
const stage = z.enum(['todo', 'review', 'ready', 'published']);
export const secureUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value);
    return url?.protocol === 'https:' && !url.username && !url.password;
  });
const facebook = secureUrl.refine((value) => {
  const host = URL.parse(value)?.hostname ?? '';
  return host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch';
});
const permissions = z
  .array(
    z.enum([
      'tickets',
      'workflow',
      'publish',
      'plan',
      'projects',
      'stories',
      'media',
      'website',
      'sumat',
      'sportsfest',
      'print',
    ]),
  )
  .max(12)
  .transform(unique);
const localImage = z
  .string()
  .regex(/^\/api\/admin\/newsroom\/images\?id=[1-9]\d*&preview=[0-9a-f]{64}$/);
export const fileFields = z.object({
  name: label(250),
  url: secureUrl.or(localImage),
  kind: label(40),
  previewUrl: z
    .union([
      secureUrl,
      localImage,
      z
        .string()
        .max(2048)
        .regex(/^\/api\/admin\/newsroom\/drive\?[^\s#]+$/),
    ])
    .nullish(),
});
const fieldId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,79}$/i)
  .refine((key) => !Object.hasOwn(Object.prototype, key) && key !== 'prototype');
const fieldOptions = z
  .array(label(80))
  .max(100)
  .refine((items) => unique(items.map((item) => item.toLowerCase())).length === items.length);
const builtins = new Map(projectFields({}).map((field) => [field.id, field.kind]));
// Existing project forms still send the original definition as a concurrency guard.
builtins.set('tags', 'tags');
const projectField = z
  .strictObject({
    id: fieldId,
    name: label(80),
    kind: z.enum(
      Object.keys(fieldKinds) as [keyof typeof fieldKinds, ...(keyof typeof fieldKinds)[]],
    ),
    hidden: z.boolean().optional(),
    required: z.boolean().optional(),
    options: fieldOptions.optional(),
  })
  .refine((field) =>
    builtins.has(field.id)
      ? field.kind === builtins.get(field.id)
      : !['title', 'status', 'tags'].includes(field.kind) &&
        (field.kind !== 'people' || field.id.startsWith('custom-')),
  );
const projectDefinitions = z
  .array(projectField)
  .max(60)
  .refine((fields) => {
    const keys = new Set(fields.map((field) => field.id));
    return (
      keys.size === fields.length &&
      unique(fields.map((field) => field.name.toLowerCase())).length === fields.length &&
      keys.has('title') &&
      keys.has('status') &&
      !fields.some((field) => field.id === 'title' && field.hidden)
    );
  });
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const fieldValues = z
  .record(
    fieldId,
    z.union([z.string().max(20000), z.array(label(80)).max(100), z.number(), z.boolean()]),
  )
  .refine((values) => Object.keys(values).length <= 60);
const eventFields = {
  eventId: id.nullish(),
  eventDate: z.iso.date().nullish(),
  eventEnd: z.iso.date().nullish(),
  output: z.string().trim().max(80).optional(),
  tags: z.array(label(80)).max(100).transform(unique).optional(),
  values: fieldValues.optional(),
};
const validRange = (row: Pick<FieldRow, 'eventDate' | 'eventEnd'>) =>
  !row.eventEnd || (!!row.eventDate && row.eventEnd >= row.eventDate);
const customValues = {
  number: z.number(),
  checkbox: z.boolean(),
  multi: z.array(z.string()),
  link: secureUrl,
  date: z.iso.date(),
  datetime: z.iso.datetime({ local: true }),
  text: z.string(),
  select: z.string(),
  rich: z.string(),
};
export function validateTicketFields(fields: ReturnType<typeof projectFields>, row: FieldRow) {
  if (!validRange(row)) throw new NewsroomError('Choose an end date on or after the start date.');
  for (const field of fields) {
    const issue = fieldError(field, row);
    if (issue) throw new NewsroomError(issue);
    const value = row.values?.[field.id];
    if (value === undefined || value === '' || builtins.has(field.id)) continue;
    if (field.kind in customValues) {
      const schema = customValues[field.kind as keyof typeof customValues];
      if (!schema.safeParse(value).success)
        throw new NewsroomError(`Check the value for ${field.name}.`);
    }
  }
}

export const ticketFields = z.object({
  ...eventFields,
  projectId: id,
  title: label(250),
  type: z.string().trim().max(80),
  requirements: z.string().max(20000),
  requirementsRich: z.string().max(131072).nullish(),
  caption: z.string().max(10000).optional(),
  stage,
  backlog: z.boolean(),
  postAt: instant,
  coverageAt: instant,
  location: z.string().max(500),
  assignees: z
    .array(z.object({ personId: id, duty: z.string().trim().max(80).default('') }))
    .max(100),
  reviewerIds: ids,
  storyId: id.nullish(),
});
const rowId = label(100).refine(
  (value) => !['__proto__', 'constructor', 'prototype'].includes(value),
);
function creationDefaults(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  return {
    type: '',
    requirements: '',
    stage: 'todo',
    backlog: false,
    postAt: null,
    coverageAt: null,
    location: '',
    assignees: [],
    reviewerIds: [],
    ...raw,
  };
}
const planRow = z.preprocess(
  creationDefaults,
  ticketFields
    .omit({ projectId: true, storyId: true })
    .extend({ rowId, stage: z.literal('todo') })
    .refine(validRange),
);
const planTab = z.object({
  standaloneIndex: z.number().int().nonnegative().optional(),
  eventIds: ids.optional(),
  id: rowId,
  table: z.boolean().optional(),
  tableHidden: z.boolean().optional(),
  name: label(80),
  hidden: z.array(fieldId).max(100).optional(),
  shown: z.array(fieldId).max(100).optional(),
  before: z.record(z.string(), z.unknown()).optional(),
  after: z.record(z.string(), z.unknown()).optional(),
  archived: z.boolean().optional(),
});
const draft = z
  .looseObject({
    tabs: z.array(planTab).min(1).max(100).optional(),
    rows: z
      .array(
        z.looseObject({
          rowId,
          tabId: rowId.optional(),
          eventId: id.nullish(),
          reviewerIds: z.array(id).max(300).optional(),
          fileName: z.string().max(250).optional(),
          fileUrl: z.string().max(2048).optional(),
        }),
      )
      .max(500),
  })
  .refine((doc) => unique(doc.rows.map((row) => row.rowId)).length === doc.rows.length)
  .refine((doc) => {
    if (!doc.tabs) return true;
    const tabs = new Set(doc.tabs.map((tab) => tab.id));
    return (
      tabs.size === doc.tabs.length && doc.rows.every((row) => !row.tabId || tabs.has(row.tabId))
    );
  })
  .refine((doc) => new TextEncoder().encode(JSON.stringify(doc)).length <= 384 * 1024);
const projectLogo = z
  .string()
  .regex(/^\/api\/admin\/newsroom\/logo\?key=[a-f0-9-]{36}\.(png|webp|jpg)$/);
const eventDetails = z.strictObject({
  name: label(120),
  description: z.string().trim().max(5000),
  startDate: z.iso.date().nullable(),
  endDate: z.iso.date().nullable(),
  completed: z.boolean(),
});
const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('deleteEvent'),
    projectId: id,
    id,
    previous: eventDetails,
  }),
  eventDetails
    .extend({
      action: z.literal('saveEvent'),
      projectId: id,
      id: id.optional(),
      previous: eventDetails.optional(),
    })
    .refine((event) => (event.id === undefined) === (event.previous === undefined), {
      path: ['previous'],
    })
    .refine((event) => !event.endDate || (!!event.startDate && event.endDate >= event.startDate), {
      path: ['endDate'],
    }),
  z.strictObject({
    action: z.literal('saveProject'),
    id: id.optional(),
    name: label(120),
    prefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9]{0,9}$/),
    year: label(20).min(4),
    logo: z.enum([
      'torch',
      'initials',
      'newspaper',
      'trophy',
      'camera',
      'file-pen-line',
      'bookmark',
    ]),
    logoUrl: projectLogo.nullish(),
    defaultTime: timeOfDay,
    reminderTime: timeOfDay.optional(),
    defaultFolder: z.boolean().optional(),
    defaultDocument: z.boolean().optional(),
    fields: projectDefinitions.nullish(),
    previousFields: projectDefinitions.nullish(),
    ticketTypes: z
      .array(label(80))
      .max(80)
      .refine((types) => new Set(types.map((t) => t.toLowerCase())).size === types.length)
      .optional(),
    memberIds: ids,
    reviewerIds: ids,
    columns: z
      .array(z.object({ stage, name: label(60) }))
      .length(4)
      .refine((columns) => unique(columns.map((c) => c.stage)).length === 4),
    archived: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal('saveFields'),
    projectId: id,
    fields: projectDefinitions,
    previousFields: projectDefinitions.nullish(),
  }),
  z.strictObject({ action: z.literal('addTicketType'), projectId: id, name: label(80) }),
  z.strictObject({ action: z.literal('archiveProject'), id, archived: z.boolean() }),
  z.strictObject({
    action: z.literal('saveRole'),
    id: id.optional(),
    name: label(80),
    permissions,
  }),
  z.strictObject({
    action: z.literal('invitePerson'),
    name: label(80),
    email: z.email().max(254).toLowerCase(),
    department: z.string().trim().max(80).optional(),
    position: z.string().trim().max(80).optional(),
    roleId: id,
  }),
  z.strictObject({
    action: z.literal('assignDepartment'),
    personId: id,
    department: z.string().trim().max(80),
    position: z.string().trim().max(80).optional(),
  }),
  z.strictObject({ action: z.literal('assignRole'), personId: id, roleId: id }),
  z
    .strictObject({
      action: z.literal('saveTicket'),
      useDefaultReviewers: z.boolean().optional(),
      revision: id.optional(),
      id: id.optional(),
      version: id.optional(),
      ...ticketFields.shape,
    })
    .refine(validRange),
  z
    .strictObject({
      action: z.literal('rescheduleTicket'),
      id,
      revision: id,
      postAt: z.iso.datetime().optional(),
      eventDate: z.iso.date().optional(),
    })
    .refine((c) => !!c.postAt !== !!c.eventDate),
  z.strictObject({
    action: z.literal('assignTicketEvent'),
    id,
    revision: id,
    eventId: id.nullable(),
  }),
  z.strictObject({
    action: z.literal('moveTicket'),
    beforeId: id.nullish(),
    revision: id.optional(),
    id,
    stage,
    backlog: z.boolean().optional(),
    note: z.string().trim().max(5000).optional(),
  }),
  z.strictObject({ action: z.literal('checkTicket'), id, checked: z.boolean(), version: id }),
  z
    .strictObject({
      action: z.literal('comment'),
      id,
      text: z.string().trim().max(20000),
      mentionIds: ids,
      richText: z.string().max(131072).nullish(),
      imageIds: z.array(id).max(8).transform(unique).optional(),
    })
    .refine((c) => Boolean(c.text || c.imageIds?.length)),
  z.strictObject({
    action: z.literal('addFile'),
    id,
    name: label(250),
    url: secureUrl,
    kind: label(40).refine(
      (k) => !k.toLowerCase().startsWith('drive-') && !k.toLowerCase().startsWith('private-'),
    ),
  }),
  z.strictObject({
    action: z.literal('publishTicket'),
    id,
    revision: id.optional(),
    channels: z
      .array(z.enum(['website', 'facebook', 'other']))
      .min(1)
      .max(3)
      .transform(unique),
    facebookCaption: z.string().trim().min(1).max(10000).optional(),
    facebookUrls: z.array(facebook).max(30).transform(unique),
    publishedAt: z.iso.datetime().optional(),
  }),
  z.strictObject({ action: z.literal('linkFacebook'), id, url: facebook }),
  z.strictObject({
    action: z.literal('moveToBoard'),
    ids: z.array(id).min(1).max(50).transform(unique),
  }),
  z.strictObject({
    action: z.literal('savePlan'),
    id: id.optional(),
    projectId: id,
    title: label(250),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    document: draft,
    version: z.number().int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal('createTickets'),
    projectId: id,
    planId: id,
    version: id,
    rows: z
      .array(planRow)
      .min(1)
      .max(50)
      .refine((rows) => unique(rows.map((r) => r.rowId)).length === rows.length),
  }),
  z.strictObject({ action: z.literal('readNotifications'), ids }),
  z.strictObject({
    action: z.literal('savePreferences'),
    push: z.boolean(),
    assignments: z.boolean(),
    reviews: z.boolean(),
    mentions: z.boolean(),
    reminders: z.boolean(),
    reminderHours: z.number().int().min(1).max(168),
  }),
]);
// Only a new ticket may omit standard fields. A partial edit must never
// silently reset an existing assignment, schedule or workflow stage.
export const newsroomAction = z.preprocess((raw) => {
  if (
    raw &&
    typeof raw === 'object' &&
    'action' in raw &&
    raw.action === 'saveTicket' &&
    !('id' in raw && raw.id !== undefined)
  ) {
    return creationDefaults({ ...raw, useDefaultReviewers: !('reviewerIds' in raw) });
  }
  return raw;
}, actionSchema);
export type NewsroomAction = z.infer<typeof newsroomAction>;
export type ActionOf<K extends NewsroomAction['action']> = Extract<NewsroomAction, { action: K }>;
