/**
 * Where an inbox page starts. The inbox only goes to newer or older letters, so a page
 * begins just past one letter (its arrival second and number) instead of counting rows to skip.
 */
export interface InboxCursor {
  dir: 'before' | 'after';
  /** When the letter arrived, in whole seconds. */
  at: number;
  id: number;
}

const CURSOR = /^(\d{1,11})-(\d{1,9})$/;

/** The cursor in `?before=` or `?after=`, or null for the newest page and for anything unreadable. */
export function parseCursor(params: URLSearchParams): InboxCursor | null {
  for (const dir of ['before', 'after'] as const) {
    const match = CURSOR.exec(params.get(dir) ?? '');
    if (match) return { dir, at: Number(match[1]), id: Number(match[2]) };
  }
  return null;
}

/** The query string that starts a page at this letter. */
export const cursorQuery = (dir: InboxCursor['dir'], letter: { receivedAt: Date; id: number }) =>
  `${dir}=${Math.floor(letter.receivedAt.getTime() / 1000)}-${letter.id}`;
