/// <reference types="vite/client" />
import {
  type Person,
  type Project,
  type ProjectEvent,
  type Stage,
  stageNames,
  type Ticket,
  type WorkspaceProps,
} from '../../../core/newsroom';
import { manilaDay } from '../../../core/sportsfest/display';
import { formatClock } from '../../../core/when';

export type ProjectProps = WorkspaceProps & {
  project: Project;
  tickets: Ticket[];
  today: string;
  people: Map<number, Person>;
};
export interface Filters {
  person: number;
  date: string;
  stage: Stage | '';
  query: string;
  type: string;
  output: string;
  eventId: number;
  missingLink: boolean;
  open: boolean;
  backlog: boolean;
}
export const defaultFilters: Filters = {
  person: 0,
  date: '',
  stage: '',
  query: '',
  type: '',
  output: '',
  eventId: 0,
  missingLink: false,
  open: false,
  backlog: false,
};
export const defaultColumns = Object.entries(stageNames).map(([stage, name]) => ({
  stage: stage as Stage,
  name,
}));
export const stageIcons = {
  todo: 'circle',
  review: 'eye',
  ready: 'circle-check',
  published: 'check-check',
};
export const day = (iso: string) => manilaDay(new Date(iso));
const short = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Manila',
});
export const shortDate = (iso: string) => short.format(new Date(iso));
export const tomorrow = (today: string) =>
  new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);

export function postingLabel(at: string | null, today: string) {
  if (!at) return 'Unscheduled';
  const date = day(at);
  const label =
    date === today
      ? 'Today'
      : date === tomorrow(today)
        ? 'Tomorrow'
        : shortDate(at) + (date.slice(0, 4) !== today.slice(0, 4) ? ` ${date.slice(0, 4)}` : '');
  return `${label}, ${formatClock(new Date(at))}`;
}

export function filterTickets(
  tickets: Ticket[],
  f: Filters,
  today: string,
  events?: Pick<ProjectEvent, 'id' | 'name' | 'projectId'>[],
) {
  const query = f.query.trim().toLowerCase();
  const next = tomorrow(today);
  const eventNames = query ? new Map(events?.map((event) => [event.id, event])) : undefined;
  return tickets.filter((t) => {
    if (
      t.backlog !== f.backlog ||
      (f.stage && t.stage !== f.stage) ||
      (f.open && t.stage === 'published') ||
      (f.type && f.type !== t.type) ||
      (f.output && f.output !== t.output) ||
      (f.eventId === -1 ? !!t.eventId : f.eventId > 0 && t.eventId !== f.eventId)
    )
      return false;
    if (
      f.person === -1
        ? t.assignees.length
        : f.person && !t.assignees.some((a) => a.personId === f.person)
    )
      return false;
    if (f.missingLink && (t.stage !== 'published' || t.facebookUrls.length)) return false;
    const event = t.eventId ? eventNames?.get(t.eventId) : undefined;
    if (
      query &&
      ![
        t.key,
        t.title,
        t.output ?? '',
        t.type,
        event?.projectId === t.projectId ? event.name : '',
      ].some((value) => value.toLowerCase().includes(query))
    )
      return false;
    if (!f.date) return true;
    const date = ticketDate(t);
    if (!date) return f.date === 'unscheduled';
    const end = t.eventEnd ?? date;
    return f.date === 'nextTwo' ? date <= next && end >= today : date <= f.date && end >= f.date;
  });
}

export function ticketDate(t: Ticket) {
  return t.eventDate || (t.postAt ? day(t.postAt) : '');
}
export function byPosting(a: Ticket, b: Ticket) {
  return (
    (ticketDate(a) || 'Z').localeCompare(ticketDate(b) || 'Z') ||
    (a.postAt ?? '').localeCompare(b.postAt ?? '') ||
    a.id - b.id
  );
}
export function workload(tickets: Ticket[]) {
  const counts = new Map<number, number>();
  for (const ticket of tickets) {
    if (ticket.backlog || ticket.stage === 'published') continue;
    for (const id of new Set(ticket.assignees.map((a) => a.personId)))
      counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}
export function checkLabel(ticket: Ticket, people: Map<number, Person>) {
  const current = ticket.checks.filter((c) => c.version === ticket.version);
  if (!current.length) return `No checks on version ${ticket.version}`;
  const who =
    current.length > 1
      ? `${current.length} people`
      : (people.get(current[0].personId)?.name.split(' ')[0] ?? 'A reviewer');
  return `${who} checked version ${ticket.version}`;
}
export function calendarDays(month: string) {
  const start = new Date(`${month}-01T00:00:00Z`);
  const count = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  const offset = start.getUTCDay();
  return Array.from({ length: Math.ceil((count + offset) / 7) * 7 }, (_, i) =>
    new Date(start.getTime() + (i - offset) * 86400000).toISOString().slice(0, 10),
  );
}
