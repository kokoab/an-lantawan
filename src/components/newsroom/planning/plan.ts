import type { JSONContent } from '@tiptap/core';
import { z } from 'zod';
import type { Person } from '../../../core/newsroom';
import {
  eventLabel,
  type FieldRow,
  fieldError,
  fieldText,
  type ProjectField,
} from '../../../core/newsroom-fields';
import { day } from '../projects/display';
import { https } from '../tickets/editorial';
import { imageNodes, readRich } from '../tickets/richText';

const id = z.number().int().positive();
const key = z.string().regex(/^[a-z0-9-]{1,100}$/i);
const rowSchema = z.object({
  rowId: key,
  tabId: key.default('main'),
  eventId: id.nullish(),
  eventDate: z.string().nullable().optional(),
  eventEnd: z.string().nullable().optional(),
  output: z.string().optional(),
  tags: z.array(z.string()).optional(),
  values: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
    .optional(),
  requirementsRich: z.string().nullish(),
  title: z.string().default(''),
  type: z.string().default(''),
  requirements: z.string().default(''),
  postAt: z.iso.datetime().nullable().default(null),
  coverageAt: z.iso.datetime().nullable().default(null),
  location: z.string().default(''),
  backlog: z.boolean().default(false),
  stage: z.literal('todo').default('todo'),
  assignees: z.array(z.object({ personId: id, duty: z.string().default('') })).default([]),
  reviewerIds: z.array(id).default([]),
  fileName: z.string().default(''),
  fileUrl: z.string().default(''),
  createFolder: z.boolean().default(false),
  createDocument: z.boolean().default(false),
});
// Only fresh drafts created while the initial Drive lookup runs carry this
// temporary flag. Resolve it before saving and clear it on any explicit choice.
export type Row = z.infer<typeof rowSchema> & { pendingDriveDefaults?: boolean };
export function applyDriveDefaults(
  row: Row,
  connected: boolean | undefined,
  defaults: { folder: boolean; document: boolean },
) {
  if (connected === undefined) {
    row.pendingDriveDefaults = true;
    return;
  }
  delete row.pendingDriveDefaults;
  row.createFolder = connected && defaults.folder;
  row.createDocument = connected && defaults.document;
}

export type PlanDocument = { tabs: PlanTab[]; rows: Row[] };

export function newRow(reviewerIds: number[] = [], type = '', tabId = 'main'): Row {
  return rowSchema.parse({ rowId: crypto.randomUUID(), tabId, type, reviewerIds });
}
// Empty events belong to the tab. Linked tickets can move independently of their
// original rows, including back to standalone, without rewriting saved plan history.
export function groupRows(
  rows: Row[],
  eventIds: number[] = [],
  linkedEvents: ReadonlyMap<string, number | null> = new Map(),
  standaloneIndex?: number,
) {
  const groups = new Map<number, Row[]>();
  for (const id of eventIds) groups.set(id, []);
  const standalone: Row[] = [];
  for (const row of rows) {
    const id = linkedEvents.has(row.rowId) ? linkedEvents.get(row.rowId) : row.eventId;
    if (id == null) {
      standalone.push(row);
      continue;
    }
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  const sections: { eventId: number | null; rows: Row[]; offset: number }[] = [];
  for (const [eventId, members] of groups) {
    sections.push({ eventId, rows: members, offset: 0 });
  }
  if (standalone.length)
    sections.splice(standaloneIndex ?? sections.length, 0, {
      eventId: null,
      rows: standalone,
      offset: 0,
    });
  let offset = 0;
  for (const group of sections) {
    group.offset = offset;
    offset += group.rows.length;
  }
  return sections;
}
// Mirror the server change without remounting editors or resetting the active tab.
export function clearPlanEvent(doc: PlanDocument, id: number) {
  for (const row of doc.rows) if (row.eventId === id) delete row.eventId;
  for (const tab of doc.tabs) {
    if (!tab.eventIds) continue;
    const index = tab.eventIds.indexOf(id);
    if (index < 0) continue;
    tab.eventIds.splice(index, 1);
    if (tab.standaloneIndex && index < tab.standaloneIndex) tab.standaloneIndex--;
  }
}
export function includeEvent(tab: PlanTab, eventId: number) {
  tab.table = true;
  delete tab.tableHidden;
  if (!tab.eventIds?.includes(eventId)) tab.eventIds = [...(tab.eventIds ?? []), eventId];
}
// Copy the brief and settings, leaving uploaded binaries attached to the source ticket.
export function duplicateRow(source: Row, tabId: string): Row {
  const row = structuredClone(source);
  row.tabId = tabId;
  row.rowId = crypto.randomUUID();
  const rich = readRich(row.requirementsRich);
  if (imageNodes(rich).length) {
    function strip(node: JSONContent) {
      if (node.content) {
        node.content = node.content.filter((child) => child.type !== 'image');
        node.content.forEach(strip);
      }
    }
    if (rich) strip(rich);
    row.requirementsRich = JSON.stringify(rich);
  }
  return row;
}
export function ticketFields(row: Row) {
  const {
    tabId,
    fileName,
    fileUrl,
    createFolder,
    createDocument,
    pendingDriveDefaults,
    ...fields
  } = row;
  return fields;
}
// Older linked tickets only have a Manila posting timestamp. Use it for display,
// as the calendar does, without adding a second date to the ticket or its reminders.
export function planFieldText(
  field: ProjectField,
  row: FieldRow & { postAt: string | null },
  people: Person[] | Map<number, Person>,
) {
  if (field.id === 'date' && !row.eventDate && row.postAt)
    return eventLabel({ eventDate: day(row.postAt) });
  return fieldText(field, row, people);
}
export function rowErrors(row: Row, fields: ProjectField[] = []) {
  const errors = new Map<string, string>();
  if (!row.title.trim() || row.title.length > 250)
    errors.set('title', 'Enter a title of up to 250 characters.');
  for (const field of fields) {
    const error = fieldError(field, row);
    if (error) errors.set(field.id, error);
  }
  if (row.fileUrl && !https(row.fileUrl))
    errors.set('details', 'Use an https link for the reference.');
  if (row.fileName && !row.fileUrl) errors.set('details', 'Add a link for the named reference.');
  if (row.fileName.length > 250 || row.requirements.length > 20000)
    errors.set('details', 'Shorten the link name or requirements.');
  return errors;
}
export function validateSelection(rows: Row[], fields: ProjectField[] = []) {
  if (!rows.length || rows.length > 50) return 'Choose between 1 and 50 rows.';
  if (new Set(rows.map((row) => row.rowId)).size !== rows.length)
    return 'Remove duplicate rows before creating tickets.';
  for (const row of rows) {
    const error = rowErrors(row, fields).values().next().value;
    if (error) return error;
  }
  return '';
}
const empty = (): JSONContent => ({ type: 'doc', content: [{ type: 'paragraph' }] });
const nodes = new Set([
  'doc',
  'paragraph',
  'text',
  'heading',
  'hardBreak',
  'bulletList',
  'orderedList',
  'listItem',
]);
const marks = new Set(['bold', 'italic', 'underline', 'link']);
// Validate saved notes before handing them back to ProseMirror. Never render stored HTML.
function validNote(node: JSONContent, depth = 0): boolean {
  return (
    depth < 32 &&
    !!node &&
    nodes.has(node.type ?? '') &&
    (depth > 0 || node.type === 'doc') &&
    (!node.text || typeof node.text === 'string') &&
    (!node.marks ||
      node.marks.every(
        (mark) => marks.has(mark.type) && (mark.type !== 'link' || https(mark.attrs?.href)),
      )) &&
    (!node.content || node.content.every((child) => validNote(child, depth + 1)))
  );
}
const note = z
  .custom<JSONContent>((v) => !!v && validNote(v as JSONContent))
  .default(empty)
  .transform((doc) => (doc.content?.length ? doc : empty()));
const tabSchema = z.object({
  id: key,
  // Existing plans predate notes-only tabs, including empty ticket tables.
  table: z.boolean().default(true),
  tableHidden: z.boolean().optional(),
  standaloneIndex: z.number().int().nonnegative().optional(),
  eventIds: z.array(id).optional(),
  name: z.string().trim().min(1).max(80),
  before: note,
  after: note,
  hidden: z.array(z.string()).default([]),
  shown: z.array(z.string()).default([]),
  archived: z.boolean().optional(),
});
export type PlanTab = z.infer<typeof tabSchema>;
export function newTab(name: string, id: string = crypto.randomUUID()): PlanTab {
  return { id, name, table: false, before: empty(), after: empty(), hidden: [], shown: [] };
}
export function duplicateTab(source: PlanTab): PlanTab {
  return {
    ...structuredClone(source),
    id: crypto.randomUUID(),
    name: `${source.name.slice(0, 75)} copy`,
  };
}
export function visible(tab: PlanTab, field: ProjectField) {
  if (field.id === 'title') return true;
  return tab.shown.includes(field.id) || (!field.hidden && !tab.hidden.includes(field.id));
}
export function toggleColumn(tab: PlanTab, id: string, show: boolean) {
  if (id === 'title') return;
  tab.hidden = tab.hidden.filter((key) => key !== id);
  tab.shown = tab.shown.filter((key) => key !== id);
  (show ? tab.shown : tab.hidden).push(id);
}
// Keep legacy rows and their links in the first tab. Validate the entire document before
// enabling autosave so a damaged or unknown tab cannot silently lose its rows.
export function readPlan(document: Record<string, unknown>): PlanDocument {
  const tabs = tabSchema
    .array()
    .min(1)
    .max(100)
    .safeParse(
      document.tabs ?? [
        {
          ...newTab('Beats', 'main'),
          table: true,
          before: document.before ?? empty(),
          after: document.after ?? empty(),
        },
      ],
    );
  const firstId = tabs.data?.[0]?.id ?? 'main';
  const rows = rowSchema
    .extend({ tabId: key.default(firstId) })
    .array()
    .safeParse(document.rows ?? []);
  const tabIds = new Set(tabs.data?.map((tab) => tab.id));
  if (
    !tabs.success ||
    !tabs.data.some((tab) => !tab.archived) ||
    tabIds.size !== tabs.data.length ||
    !rows.success ||
    rows.data.some((row) => !tabIds.has(row.tabId)) ||
    new Set(rows.data.map((row) => row.rowId)).size !== rows.data.length
  )
    throw Error('This plan has an unsupported format. Open a previous version to recover it.');
  // A stale flag must never hide existing drafts, ticket links or discussion notes.
  const withRows = new Set(rows.data.map((row) => row.tabId));
  for (const tab of tabs.data) {
    if (
      tab.eventIds?.length ||
      withRows.has(tab.id) ||
      tab.after.content?.some((node) => node.content?.length)
    )
      tab.table = true;
  }
  return { tabs: tabs.data, rows: rows.data };
}

const monthFormat = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});
export const monthName = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));
export const isMonth = (month: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month);

export function planMonths(year: string, current: string, saved: string[]) {
  const start =
    Number(/^([12]\d{3})\s*[-–]/.exec(year)?.[1]) ||
    Number(current.slice(0, 4)) - Number(Number(current.slice(5)) < 8);
  const months = new Set(saved.filter(isMonth));
  for (let i = 0; i < 12; i++) {
    months.add(new Date(Date.UTC(start, 7 + i, 1)).toISOString().slice(0, 7));
  }
  return [...months].sort().map((value) => ({ value, label: monthName(value) }));
}
