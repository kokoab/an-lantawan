import type { Ticket } from './newsroom';

export type RankedCard = Pick<Ticket, 'id' | 'eventDate' | 'postAt' | 'boardRank'>;

// Until a card is moved, the event date or legacy posting time orders it. Unscheduled cards follow dated work.
export function boardPosition(card: RankedCard) {
  const scheduled = card.eventDate ?? card.postAt;
  return card.boardRank ?? (scheduled ? Date.parse(scheduled) : 864000000000000);
}
export function compareBoardCards(a: RankedCard, b: RankedCard) {
  return boardPosition(a) - boardPosition(b) || a.id - b.id;
}

export function insertPosition(cards: RankedCard[], beforeId: number | null) {
  const sorted = cards.toSorted(compareBoardCards);
  const index = beforeId === null ? sorted.length : sorted.findIndex((c) => c.id === beforeId);
  if (index < 0) return null;
  const left = index > 0 ? boardPosition(sorted[index - 1]) : undefined;
  const right = index < sorted.length ? boardPosition(sorted[index]) : undefined;
  const midpoint =
    left === undefined
      ? (right ?? Date.now()) - 60000
      : right === undefined
        ? left + 60000
        : (left + right) / 2;
  if (left === undefined || right === undefined || (midpoint > left && midpoint < right))
    return { rank: midpoint, rebalance: [] as { id: number; rank: number }[] };
  // Equal deadlines (or exhausted floating point precision). Spread the tied
  // run between its neighbours without touching other lanes or ticket versions.
  let start = index - 1,
    end = index;
  while (start > 0 && boardPosition(sorted[start - 1]) >= left - 1000) start--;
  while (end + 1 < sorted.length && boardPosition(sorted[end + 1]) <= right + 1000) end++;
  const low = left - 1000,
    step = (right + 1000 - low) / (end - start + 3);
  return {
    rank: low + (index - start + 1) * step,
    rebalance: sorted
      .slice(start, end + 1)
      .map(({ id }, n) => ({ id, rank: low + step * (n + 1 + (start + n >= index ? 1 : 0)) })),
  };
}
