import type { Permission, Person, Stage } from '../../../core/newsroom';
import { day } from './display';

export function defaultGrouping(role: number | undefined, permissions: Permission[]) {
  if (role && role <= 4) return role === 4;
  return !permissions.includes('tickets') && !permissions.includes('workflow');
}

type Lane<T> = { stage: Stage; name: string; items: T[] };
export function assigneeRows<T extends { assignees: { personId: number }[] }>(
  lanes: Lane<T>[],
  me: Person,
  people: Map<number, Person>,
  filter: number,
) {
  function group(id: number) {
    const person = id === me.id ? me : people.get(id);
    return {
      id,
      person,
      name: id === -1 ? 'Unassigned' : (person?.name ?? 'Former member'),
      count: 0,
      lanes: lanes.map((lane) => ({ ...lane, items: [] as T[] })),
    };
  }
  const rows = new Map<number, ReturnType<typeof group>>();
  const first = filter || me.id;
  rows.set(first, group(first));
  lanes.forEach((lane, index) => {
    for (const ticket of lane.items) {
      const ids = new Set(ticket.assignees.map((a) => a.personId));
      if (!ids.size) ids.add(-1);
      for (const id of ids) {
        if (filter && filter !== id) continue;
        const row = rows.get(id) ?? group(id);
        row.count++;
        row.lanes[index].items.push(ticket);
        rows.set(id, row);
      }
    }
  });
  if (!filter && !rows.has(-1)) rows.set(-1, group(-1));
  return [...rows.values()].sort((a, b) => {
    if (a.id === me.id || b.id === -1) return -1;
    if (b.id === me.id || a.id === -1) return 1;
    return a.name.localeCompare(b.name);
  });
}

// Manila has no daylight saving. Shifting by calendar days preserves even sub-minute times.
export function rescheduledTime(postAt: string, date: string) {
  return new Date(Date.parse(postAt) + (Date.parse(date) - Date.parse(day(postAt)))).toISOString();
}
