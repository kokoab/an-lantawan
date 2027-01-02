/** How many people the picker lists at once. */
export const SUGGESTION_LIMIT = 8;

/** A name as the picker compares it: no accents, no capitals, single spaces. */
export function normalise(text: string) {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** A name as someone typed it, with single spaces and nothing around it. */
export const cleanName = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The same person to the server: capitals and spacing do not matter, accents do. */
export const sameKey = (text: string) => cleanName(text.normalize('NFC')).toLowerCase();

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every typed word has to start some word of the name: “fra bat” finds “Francis Angelo C. Batiancela”. */
export function matchesQuery(name: string, query: string) {
  const words = normalise(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const parts = normalise(name).split(' ');
  return words.every((w) => parts.some((p) => p.startsWith(w)));
}

/**
 * The people a query finds, best first: names that start with the query, then the other
 * matches, each alphabetical. People already chosen and repeats in the list are left out.
 */
export function searchPeople(
  query: string,
  people: string[],
  chosen: string[] = [],
  limit = SUGGESTION_LIMIT,
) {
  const q = normalise(query);
  const typed = sameKey(query);
  const skip = new Set(chosen.map(sameKey));
  const found: Array<{ name: string; key: string; tier: number }> = [];
  for (const name of people) {
    const id = sameKey(name);
    if (!id || skip.has(id)) continue;
    skip.add(id);
    if (!matchesQuery(name, q)) continue;
    const key = normalise(name);
    const tier = typed && id === typed ? 0 : q && key === q ? 1 : key.startsWith(q) ? 2 : 3;
    found.push({ name, key, tier });
  }
  found.sort((a, b) => a.tier - b.tier || compare(a.key, b.key) || compare(a.name, b.name));
  return found.slice(0, limit).map((f) => f.name);
}

/** The person in the list a name stands for, whatever its capitals, spacing or accents. */
export function findPerson(name: string, people: string[]) {
  const exact = sameKey(name);
  const loose = normalise(name);
  if (!loose) return null;
  return (
    people.find((p) => sameKey(p) === exact) ?? people.find((p) => normalise(p) === loose) ?? null
  );
}

export interface Suggestions {
  /** People to pick from, best first. */
  people: string[];
  /** What was typed, offered as a new person. Null when it is empty or already someone. */
  newName: string | null;
  /** Someone already chosen whose name was typed. */
  added: string | null;
}

/** What the picker lists for a query: matching people, and a new person only if nobody has that name. */
export function suggest(
  query: string,
  people: string[],
  chosen: string[] = [],
  limit = SUGGESTION_LIMIT,
): Suggestions {
  const matches = searchPeople(query, people, chosen, limit);
  const typed = cleanName(query);
  if (!typed) return { people: matches, newName: null, added: null };
  const added = findPerson(typed, chosen);
  const known = added !== null || findPerson(typed, people) !== null;
  return { people: matches, newName: known ? null : typed, added };
}

/** The names in a comma-separated list: spaced neatly, blanks dropped, repeats kept once. */
export function parseNames(text: string) {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of text.split(',')) {
    const name = cleanName(part);
    const key = normalise(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/** Adds one name to the end of the chosen ones, unless that person is already there. */
export function appendName(chosen: string[], name: string) {
  const clean = cleanName(name);
  if (!clean || chosen.some((c) => sameKey(c) === sameKey(clean))) return chosen;
  return [...chosen, clean];
}

/**
 * Adds every name in a comma-separated list. A name Staff already has, or one already chosen,
 * keeps that spelling, so different capitals never make a second person; the rest are added
 * as typed. This is also what text left in the box becomes when the story is saved.
 */
export function addNames(chosen: string[], text: string, people: string[]) {
  return parseNames(text).reduce(
    (list, name) => appendName(list, findPerson(name, people) ?? findPerson(name, list) ?? name),
    chosen,
  );
}

/**
 * What leaving the box does with the text in it. When every name is someone on Staff, or
 * already chosen, they are added and nothing is left over. Anything else stays in the box
 * for the editor to finish.
 */
export function settleText(chosen: string[], text: string, people: string[]) {
  const names = parseNames(text);
  if (!names.length) return { chosen, left: '' };
  const known = [...people, ...chosen];
  if (names.every((name) => findPerson(name, known))) {
    return { chosen: addNames(chosen, text, people), left: '' };
  }
  return { chosen, left: text };
}

export type CreditPerson = { id: number | null; name: string };
export type StaffChoice = {
  id: number;
  name: string;
  slug: string;
  avatarUrl?: string | null;
  position?: string;
};

/** Keep each staff ID even when two people share a display name. */
export function creditSuggestions(
  query: string,
  people: StaffChoice[],
  chosen: CreditPerson[],
  limit = SUGGESTION_LIMIT,
) {
  const selected = new Set(chosen.map((c) => c.id));
  const available = people.filter((p) => !selected.has(p.id));
  const found = suggest(
    query,
    available.map((p) => p.name),
    chosen.filter((c) => c.id === null).map((c) => c.name),
    limit,
  );
  const byName = Map.groupBy(available, (p) => sameKey(p.name));
  const matches = found.people.flatMap((name) => byName.get(sameKey(name)) ?? []);
  const added = findPerson(
    query,
    chosen.map((p) => p.name),
  );
  return { matches, added, newName: added ? null : found.newName };
}

/** Blurring or pasting a list must never silently choose between namesakes. */
export function resolveCreditText(
  text: string,
  people: StaffChoice[],
  chosen: CreditPerson[],
  allowNew: boolean,
) {
  const result = [...chosen];
  for (const name of parseNames(text)) {
    const exact = people.filter((p) => sameKey(p.name) === sameKey(name));
    const matches = exact.length
      ? exact
      : people.filter((p) => normalise(p.name) === normalise(name));
    if (matches.length > 1) return null;
    const person = matches[0];
    if (person) {
      if (!result.some((c) => c.id === person.id))
        result.push({ id: person.id, name: person.name });
    } else if (
      !findPerson(
        name,
        result.map((p) => p.name),
      )
    ) {
      if (!allowNew) return null;
      result.push({ id: null, name });
    }
  }
  return result;
}
