/**
 * Two letters for someone's square: their first name and the next capitalised word,
 * skipping middle initials and particles like “dela”. Francis Angelo Batiancela is FA,
 * Juan dela Cruz is JC, Chyska L. Rojas is CR.
 */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0][0]?.toUpperCase() ?? '?';
  const next = words.slice(1).find((w) => /^\p{Lu}/u.test(w) && !/^\p{Lu}\.?$/u.test(w));
  return next ? `${first}${next[0]}` : first;
}

/** The school year a date falls in. LNU's year starts in August: 2026–2027 runs Aug 2026 to Jul 2027. */
export function schoolYearOf(d: Date) {
  const manila = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const y = manila.getUTCFullYear();
  return manila.getUTCMonth() >= 7 ? `${y}–${y + 1}` : `${y - 1}–${y}`;
}

/** The new-year checklist shows from June to September, when staff change over. */
export const isYearStart = (d: Date) => {
  const m = new Date(d.getTime() + 8 * 60 * 60 * 1000).getUTCMonth();
  return m >= 5 && m <= 8;
};

/**
 * Where a position sits on the board: the editor-in-chief first, then the associate and
 * managing editors, the other editors, directors, the rest of the staff, and advisers last.
 * Positions are typed freely, so this reads the words rather than an exact list.
 */
export function positionRank(position: string) {
  const p = position.trim().toLowerCase().replace(/[‐-―]/g, '-');
  if (/\badvis[eo]r\b/.test(p)) return 7;
  if (/^editor[- ]in[- ]chief\b/.test(p)) return 1;
  if (/^associate editor\b/.test(p)) return 2;
  if (/^managing editor\b/.test(p)) return 3;
  if (/\beditor\b/.test(p)) return 4;
  if (/\bdirector\b/.test(p)) return 5;
  return 6;
}

/**
 * Sorts people on the board by the order editors gave, 1 first. People without one (0) come
 * after, by position rank and then name, so a year nobody ordered still reads sensibly.
 */
export function boardOrder<T extends { position: string; name: string; sort?: number }>(rows: T[]) {
  const place = (r: T) => (r.sort && r.sort > 0 ? r.sort : Number.POSITIVE_INFINITY);
  return [...rows].sort(
    (a, b) =>
      Math.sign(place(a) - place(b) || 0) ||
      positionRank(a.position) - positionRank(b.position) ||
      a.name.localeCompare(b.name),
  );
}

/**
 * Which school year's board /about shows, and the other years to link to. It's the year
 * asked for if that year has a board, else this school year's, else the last one before it.
 * A board added early for next year stays hidden until its school year starts.
 */
export function boardYear(years: string[], current: string, asked: string | null) {
  const shown = years
    .filter((y) => y <= current)
    .sort()
    .reverse();
  const year = asked && shown.includes(asked) ? asked : (shown[0] ?? null);
  return { year, others: shown.filter((y) => y !== year) };
}
