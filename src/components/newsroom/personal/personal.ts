import type { Plan, Project, Ticket } from '../../../core/newsroom';
import { manilaDay } from '../../../core/sportsfest/display';
import { formatWhen } from '../../../core/when';

export const fullDate = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'full',
  timeZone: 'Asia/Manila',
});
const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Manila',
});
export function when(iso: string, now: Date) {
  const date = new Date(iso);
  const label = formatWhen(date, now);
  return label.replace(/^[A-Za-z]+ \d+(?=, \d+:)/, shortDate.format(date));
}
export function planLink(plan: Plan, project?: Project) {
  return (
    '/admin?' +
    new URLSearchParams({
      view: 'plan',
      project: String(plan.projectId),
      year: project?.year ?? '',
      plan: String(plan.id),
    })
  );
}
export { byPosting } from '../projects/display';
export function todayEvents(tickets: Ticket[], now: Date) {
  const day = fullDate.format(now);
  const iso = manilaDay(now);
  return tickets
    .flatMap((ticket) =>
      ticket.eventDate
        ? ticket.eventDate <= iso && iso <= (ticket.eventEnd ?? ticket.eventDate)
          ? [{ ticket, at: iso, kind: 'Event' }]
          : []
        : [
            { ticket, at: ticket.coverageAt, kind: 'Coverage' },
            { ticket, at: ticket.postAt, kind: 'Posting' },
          ],
    )
    .filter(
      (event): event is { ticket: Ticket; at: string; kind: string } =>
        !!event.at && fullDate.format(new Date(event.at)) === day,
    )
    .sort((a, b) => a.at.localeCompare(b.at));
}
export function readSaved(person: number): number[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(`newsroom:saved:${person}`) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id) => Number.isSafeInteger(id) && id > 0) : [];
  } catch {
    return [];
  }
}
