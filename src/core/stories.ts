/** How a story's status and date change when an editor saves it. */

import { cleanName, sameKey } from './people-search';

export type StoryStatus = 'draft' | 'scheduled' | 'published' | 'archived';
export type SaveIntent = 'save' | 'draft' | 'publish' | 'unpublish' | 'archive' | 'restore';

export interface StoryState {
  status: StoryStatus;
  publishedAt: Date | null;
}

/**
 * The status and date after a save. Publishing with a date in the future schedules the
 * story; it goes live on its own at that time (see `isLive`). A story keeps its first
 * publication date when it is republished, unless an editor sets another.
 */
export function nextState(
  current: StoryState,
  intent: SaveIntent,
  chosenDate: Date | null,
  now: Date,
): StoryState {
  switch (intent) {
    case 'save': {
      const at = chosenDate ?? current.publishedAt;
      // Moving a live story's date into the future takes it off the site until then.
      if ((current.status === 'published' || current.status === 'scheduled') && at) {
        return { status: at > now ? 'scheduled' : 'published', publishedAt: at };
      }
      return { status: current.status, publishedAt: at };
    }
    case 'draft':
    case 'unpublish':
      return { status: 'draft', publishedAt: chosenDate ?? current.publishedAt };
    case 'publish': {
      const at = chosenDate ?? current.publishedAt ?? now;
      return { status: at > now ? 'scheduled' : 'published', publishedAt: at };
    }
    case 'archive':
      return { status: 'archived', publishedAt: current.publishedAt };
    case 'restore':
      return { status: 'draft', publishedAt: current.publishedAt };
  }
}

/** Whether readers can see a story right now. */
export const isLive = (s: StoryState, now: Date) =>
  s.status === 'published' ||
  (s.status === 'scheduled' && s.publishedAt !== null && s.publishedAt <= now);

export const CREDIT_ROLES = ['writer', 'photographer', 'artist', 'editor'] as const;
export type CreditRole = (typeof CREDIT_ROLES)[number];

type CreditEntry = { id: number | null; name: string; role: string };
type Credit = { personId: number | null; name: string; role: CreditRole };

/** Selected IDs always win. Resolve only typed names, including alumni, without guessing between namesakes. */
export function readCredits(
  entries: CreditEntry[],
  candidates: Array<{ id: number; name: string }> = [],
  previous: Array<{ personId: number; role: CreditRole }> = [],
): { ok: true; credits: Credit[] } | { ok: false; error: string } {
  const credits: Credit[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const role = entry.role as CreditRole;
    if (!CREDIT_ROLES.includes(role))
      return { ok: false, error: `Credit ${index + 1}: choose what they did.` };
    const name = cleanName(entry.name);
    let personId = entry.id;
    if (personId === null) {
      if (!name) return { ok: false, error: 'Enter a name or choose someone from Staff.' };
      const matches = candidates.filter((c) => sameKey(c.name) === sameKey(name));
      if (matches.length > 1)
        return {
          ok: false,
          error: 'Several people have that name. Choose the right person from Staff.',
        };
      personId = matches[0]?.id ?? null;
    } else if (!Number.isSafeInteger(personId) || personId <= 0) {
      return { ok: false, error: `Credit ${index + 1}: choose someone from the list.` };
    }
    const key = `${role}:${personId ?? `new:${sameKey(name)}`}`;
    if (seen.has(key)) return { ok: false, error: 'Credit each person once per role.' };
    seen.add(key);
    credits.push({ personId, name, role });
  }
  // A long imported byline can be retained or shortened without dropping anyone.
  if (
    credits.length > 20 &&
    !credits.every((c) => previous.some((p) => p.personId === c.personId && p.role === c.role))
  )
    return { ok: false, error: 'Keep it to 20 credits.' };
  return { ok: true, credits };
}

/** Tags typed as a comma-separated list: trimmed, without repeats, at most ten. */
export function readTags(raw: string): { ok: true; tags: string[] } | { ok: false; error: string } {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const tag = part.trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    if (tag.length > 40)
      return { ok: false, error: `“${tag.slice(0, 20)}…” is too long for a tag.` };
    if (!out.some((t) => t.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  if (out.length > 10) return { ok: false, error: 'Use at most ten tags.' };
  return { ok: true, tags: out };
}
