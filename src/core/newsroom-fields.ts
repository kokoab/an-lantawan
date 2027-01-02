import {
  type Assignment,
  defaultTicketTypes,
  type Person,
  type Project,
  type Stage,
  stageNames,
} from './newsroom';

export const fieldKinds = {
  title: 'Title',
  date: 'Date',
  select: 'Single select',
  people: 'People',
  status: 'Status',
  tags: 'Tags',
  text: 'Text',
  number: 'Number',
  checkbox: 'Checkbox',
  link: 'Link',
  multi: 'Multiple select',
  datetime: 'Date and time',
  rich: 'Rich text',
};
export type FieldValue = string | string[] | number | boolean;
export interface ProjectField {
  id: string;
  name: string;
  kind: keyof typeof fieldKinds;
  required?: boolean;
  hidden?: boolean;
  options?: string[];
}
export interface FieldRow {
  eventId?: number | null;
  title: string;
  type: string;
  assignees: Assignment[];
  stage?: Stage;
  eventDate?: string | null;
  eventEnd?: string | null;
  output?: string;
  tags?: string[];
  values?: Record<string, FieldValue>;
}
type Configuration = Pick<Project, 'fields' | 'ticketTypes'>;
export function projectFields(project: Configuration, sectionNames?: string[]): ProjectField[] {
  const sections = project.ticketTypes?.length
    ? project.ticketTypes
    : sectionNames?.length
      ? sectionNames
      : defaultTicketTypes;
  const definitions: ProjectField[] = project.fields ?? [
    { id: 'title', name: 'Ticket title', kind: 'title', required: true },
    { id: 'date', name: 'Date', kind: 'date' },
    {
      id: 'output',
      name: 'Output',
      kind: 'select',
      options: [
        'MOJO',
        'Breaking',
        'WATCH',
        'Feature',
        'Layout',
        'Explainer',
        'Cartoon',
        'Photo essay',
        'Video',
      ],
    },
    { id: 'correspondent', name: 'Correspondent', kind: 'people' },
    { id: 'creatives', name: 'Creatives & Multimedia', kind: 'people' },
    { id: 'status', name: 'Status', kind: 'status' },
    { id: 'section', name: 'Section', kind: 'select', hidden: true },
  ];
  return definitions
    .filter((f) => f.kind !== 'tags')
    .map((f) =>
      f.id === 'section' && !f.options?.length ? { ...f, options: [...sections] } : { ...f },
    );
}
function dutyField(duty = '') {
  if (duty.startsWith('custom-') || duty === 'creatives') return duty;
  return /^(photo|illustrat|layout|video|graphic|design|vj|pj|la\b)/i.test(duty)
    ? 'creatives'
    : 'correspondent';
}
export function assignmentFieldId(_project: Configuration, duty: string) {
  return dutyField(duty);
}
export function fieldAssignees(field: ProjectField, row: Pick<FieldRow, 'assignees'>) {
  return row.assignees.filter((a) => dutyField(a.duty) === field.id);
}
const dates = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export function eventLabel(row: Pick<FieldRow, 'eventDate' | 'eventEnd'>) {
  if (!row.eventDate) return '';
  const start = new Date(row.eventDate);
  if (!Number.isFinite(+start)) return '';
  const end = row.eventEnd ? new Date(row.eventEnd) : null;
  return end && +end > +start ? dates.formatRange(start, end) : dates.format(start);
}
export function fieldValue(field: ProjectField, row: FieldRow): FieldValue {
  switch (field.id) {
    case 'title':
      return row.title;
    case 'section':
      return row.type;
    case 'output':
      return row.output ?? '';
    case 'tags':
      return row.tags ?? [];
    case 'date':
      return row.eventDate ?? '';
    case 'status':
      return stageNames[row.stage ?? 'todo'];
  }
  return row.values?.[field.id] ?? '';
}
function richText(raw: string) {
  if (!raw.trim().startsWith('{')) return raw;
  function read(
    node: { type?: string; text?: string; content?: unknown[] } | null,
    depth: number,
  ): string {
    if (!node || depth > 24) return '';
    if (node.type === 'text' && typeof node.text === 'string') return node.text;
    if (!Array.isArray(node.content)) return '';
    return node.content
      .map((child) => read(child as typeof node, depth + 1))
      .join(node.type === 'paragraph' ? '' : ' ');
  }
  try {
    return read(JSON.parse(raw), 0).trim();
  } catch {
    return '';
  }
}

export function fieldText(
  field: ProjectField,
  row: FieldRow,
  people: Person[] | Map<number, Person>,
) {
  if (field.kind === 'people')
    return fieldAssignees(field, row)
      .map(
        (a) =>
          (Array.isArray(people) ? people.find((p) => p.id === a.personId) : people.get(a.personId))
            ?.name,
      )
      .filter(Boolean)
      .join(', ');
  if (field.id === 'date') return eventLabel(row);
  const value = fieldValue(field, row);
  if (field.kind === 'rich' && typeof value === 'string') return richText(value);
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}
export function fieldError(field: ProjectField, row: FieldRow): string {
  if (field.id === 'date' && row.eventEnd && (!row.eventDate || row.eventEnd < row.eventDate))
    return 'Choose an end date on or after the start date.';
  const v = field.kind === 'rich' ? fieldText(field, row, []) : fieldValue(field, row);
  const missing =
    field.kind === 'people'
      ? !fieldAssignees(field, row).length
      : Array.isArray(v)
        ? !v.length
        : typeof v === 'string'
          ? !v.trim()
          : false;
  if (missing) {
    if (field.kind === 'title') return 'Enter a ticket title.';
    return field.required ? `${field.name} is required.` : '';
  }
  if (field.kind === 'link' && typeof v === 'string' && !/^https:\/\/\S+$/i.test(v))
    return 'Use an HTTPS link for ' + field.name + '.';
  return '';
}
