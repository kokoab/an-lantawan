import type { groupRows, Row } from './plan';

type Groups = ReturnType<typeof groupRows>;
export type Move = { eventId: number | null; rowId?: string };
export type Destination = Move & { after?: boolean };

export function eventOrder(groups: Groups) {
  return groups.flatMap((group) => (group.eventId === null ? [] : [group.eventId]));
}

export function moveEvent(groups: Groups, id: number, to: Destination) {
  const order = groups.map((group) => group.eventId);
  if (!order.includes(id) || id === to.eventId) return;
  const next = order.filter((key) => key !== id);
  const at = next.indexOf(to.eventId);
  if (at < 0) return;
  next.splice(at + Number(!!to.after), 0, id);
  if (next.every((key, i) => key === order[i])) return;
  const standaloneIndex = next.indexOf(null);
  return {
    eventIds: next.filter((key) => key !== null),
    standaloneIndex:
      standaloneIndex < 0 || standaloneIndex === next.length - 1 ? undefined : standaloneIndex,
  };
}

// Read selected rows in visual order, independent of the order they were checked.
// Only replace slots belonging to this tab, preserving other tabs and row identities.
export function moveRows(rows: Row[], groups: Groups, ids: Set<string>, to: Destination) {
  const visible = groups.flatMap((group) => group.rows);
  const moving = visible.filter((row) => ids.has(row.rowId));
  if (!moving.length || moving.length !== ids.size || (to.rowId && ids.has(to.rowId))) return;
  const sections = groups.map(({ eventId, rows }) => ({
    eventId,
    rows: rows.filter((row) => !ids.has(row.rowId)),
  }));
  if (!sections.some((group) => group.eventId === null)) sections.push({ eventId: null, rows: [] });
  const target = sections.find((group) => group.eventId === to.eventId);
  if (!target) return;
  const at = to.rowId ? target.rows.findIndex((row) => row.rowId === to.rowId) : target.rows.length;
  if (at < 0) return;
  target.rows.splice(at + Number(!!to.after), 0, ...moving);
  const next = sections.flatMap((group) => group.rows);
  const changedGroup = groups.some(
    (group) => group.eventId !== to.eventId && group.rows.some((row) => ids.has(row.rowId)),
  );
  if (!changedGroup && next.every((row, i) => row === visible[i])) return;
  const active = new Set(visible);
  let index = 0;
  return rows.map((row) => {
    if (!active.has(row)) return row;
    const item = next[index++];
    return changedGroup && ids.has(item.rowId) ? { ...item, eventId: to.eventId } : item;
  });
}

export function keyboardTarget(
  groups: Groups,
  from: Move,
  ids: Set<string>,
  key: string,
): Destination | undefined {
  const index = groups.findIndex((group) => group.eventId === from.eventId);
  if (index < 0) return;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (!from.rowId) return;
    const right = key === 'ArrowRight';
    const other = groups[index + (right ? 1 : -1)];
    if (other || (right && !groups.some((g) => g.eventId === null)))
      return { eventId: other?.eventId ?? null };
    return;
  }
  const after = key === 'ArrowDown';
  if (!from.rowId) {
    const eventId = groups[index + (after ? 1 : -1)]?.eventId;
    if (eventId !== undefined) return { eventId, after };
    return;
  }
  const peers = groups[index].rows;
  const start = peers.findIndex((row) => row.rowId === from.rowId);
  const adjacent = after ? peers.slice(start + 1) : peers.slice(0, start).reverse();
  const row = adjacent.find((row) => !ids.has(row.rowId));
  if (row) return { eventId: from.eventId, rowId: row.rowId, after };
}

export function dropTarget(
  frame: HTMLElement,
  from: Move,
  x: number,
  y: number,
): Destination | undefined {
  const el = document.elementFromPoint(x, y);
  if (!el || !frame.contains(el)) return;
  if (el.closest('[data-standalone]')) return from.rowId ? { eventId: null } : undefined;
  const body = el.closest<HTMLElement>('tbody[data-group]');
  const tr = el.closest<HTMLElement>('tr');
  if (!body || !tr) return;
  const eventId = Number(body.dataset.group) || null;
  if (!from.rowId) {
    // Crossing a header moves the whole source group past it, including collapsed rows.
    const source = frame.querySelector(`tbody[data-group="${from.eventId}"]`);
    if (!source || source === body) return;
    return {
      eventId,
      after: !!(source.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING),
    };
  }
  const rowId = tr.dataset.row ?? tr.dataset.details;
  if (!rowId) return { eventId };
  const rect = tr.getBoundingClientRect();
  return { eventId, rowId, after: !!tr.dataset.details || y >= rect.top + rect.height / 2 };
}
