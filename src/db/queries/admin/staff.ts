import { and, asc, count, desc, eq, inArray, isNotNull, isNull, like, sql } from 'drizzle-orm';
import { sameKey } from '../../../core/people-search';
import { slugify } from '../../../core/slug';
import type { Db } from '../../client';
import { media, people, staffTerms, storyAuthors } from '../../schema';

export type PersonInput = Pick<
  typeof people.$inferInsert,
  'name' | 'slug' | 'bio' | 'photoId' | 'hasProfile' | 'canEdit'
>;

/** Everyone who can be credited, for pickers. Archived people are left out. */
export async function listPeopleChoices(db: Db) {
  return db
    .select({
      id: people.id,
      name: people.name,
      slug: people.slug,
      avatarUrl: sql<string | null>`'/media/' || ${media.key}`,
      position: sql<string>`coalesce((
        select ${staffTerms.position} from ${staffTerms}
        where ${staffTerms.personId} = ${people.id}
        order by ${staffTerms.schoolYear} desc, ${staffTerms.id} desc limit 1
      ), '')`,
    })
    .from(people)
    .leftJoin(media, eq(media.id, people.photoId))
    .where(isNull(people.archivedAt))
    .orderBy(asc(people.name));
}

/** People with their story counts, filtered by name. */
export async function listPeople(db: Db, { q, archived }: { q: string; archived: boolean }) {
  const counts = db
    .select({ personId: storyAuthors.personId, n: count().as('n') })
    .from(storyAuthors)
    .groupBy(storyAuthors.personId)
    .as('counts');
  return db
    .select({
      id: people.id,
      name: people.name,
      slug: people.slug,
      archivedAt: people.archivedAt,
      photoKey: media.key,
      stories: sql<number>`coalesce(${counts.n}, 0)`,
    })
    .from(people)
    .leftJoin(counts, eq(counts.personId, people.id))
    .leftJoin(media, eq(media.id, people.photoId))
    .where(
      and(
        archived ? isNotNull(people.archivedAt) : isNull(people.archivedAt),
        q ? like(people.name, `%${q}%`) : undefined,
      ),
    )
    .orderBy(asc(people.name));
}

export async function getPersonById(db: Db, id: number) {
  const [row] = await db.select().from(people).where(eq(people.id, id)).limit(1);
  if (!row) return null;
  const terms = await db
    .select()
    .from(staffTerms)
    .where(eq(staffTerms.personId, id))
    .orderBy(desc(staffTerms.schoolYear), asc(staffTerms.sort));
  return { ...row, terms };
}

export async function personSlugTaken(db: Db, slug: string, exceptId: number | null) {
  const [row] = await db.select({ id: people.id }).from(people).where(eq(people.slug, slug));
  return row !== undefined && row.id !== exceptId;
}

export async function createPerson(db: Db, input: PersonInput) {
  const [row] = await db.insert(people).values(input).returning({ id: people.id });
  return row.id;
}

export async function updatePerson(db: Db, id: number, input: PersonInput) {
  await db.update(people).set(input).where(eq(people.id, id));
}

export async function setPersonArchived(db: Db, id: number, archived: boolean) {
  await db
    .update(people)
    .set({ archivedAt: archived ? sql`(unixepoch())` : null })
    .where(eq(people.id, id));
}

export async function addStaffTerm(
  db: Db,
  term: Pick<
    typeof staffTerms.$inferInsert,
    'personId' | 'schoolYear' | 'position' | 'course' | 'sort' | 'onBoard'
  >,
) {
  await db.insert(staffTerms).values(term).onConflictDoNothing();
}

export async function updateStaffTerm(
  db: Db,
  personId: number,
  termId: number,
  term: { position: string; course: string | null; sort: number; onBoard: boolean },
) {
  await db
    .update(staffTerms)
    .set(term)
    .where(and(eq(staffTerms.id, termId), eq(staffTerms.personId, personId)));
}

/** Everyone on one school year's staff, with what the Staff page edits. */
export async function listStaffYear(db: Db, schoolYear: string) {
  return db
    .select({
      termId: staffTerms.id,
      position: staffTerms.position,
      course: staffTerms.course,
      onBoard: staffTerms.onBoard,
      sort: staffTerms.sort,
      personId: people.id,
      name: people.name,
      slug: people.slug,
      bio: people.bio,
      hasProfile: people.hasProfile,
      canEdit: people.canEdit,
      photoId: people.photoId,
      photoKey: media.key,
    })
    .from(staffTerms)
    .innerJoin(people, eq(people.id, staffTerms.personId))
    .leftJoin(media, eq(media.id, people.photoId))
    .where(and(eq(staffTerms.schoolYear, schoolYear), isNull(people.archivedAt)));
}

/** Positions used before, for the role suggestions. */
export async function listPositions(db: Db) {
  const rows = await db
    .selectDistinct({ position: staffTerms.position })
    .from(staffTerms)
    .orderBy(asc(staffTerms.position));
  return rows.map((r) => r.position);
}

/** A URL name for a new person: their name, with a number added if it's taken. */
export async function freePersonSlug(db: Db, name: string) {
  const base = slugify(name) || 'person';
  const rows = await db
    .select({ slug: people.slug })
    .from(people)
    .where(like(people.slug, `${base}%`));
  const taken = new Set(rows.map((r) => r.slug));
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

export async function removeStaffTerm(db: Db, personId: number, termId: number) {
  await db
    .delete(staffTerms)
    .where(and(eq(staffTerms.id, termId), eq(staffTerms.personId, personId)));
}

/** Every school year on the board, newest first, for the board editor's year picker. */
export async function listSchoolYears(db: Db) {
  const rows = await db
    .selectDistinct({ year: staffTerms.schoolYear })
    .from(staffTerms)
    .orderBy(desc(staffTerms.schoolYear));
  return rows.map((r) => r.year);
}

// SQLite lower() only folds ASCII. Seek through the name index up to the first
// accented letter (both cases), then let JS compare the complete Unicode name.
// Also include decomposed spellings used by some imported bylines.
export async function peopleByName(db: Db, names: string[]) {
  const keys = new Set(names.map(sameKey));
  const ranges = new Map<string, string>();
  for (const key of keys) {
    for (const form of [key, key.normalize('NFD')]) {
      const [prefix, letter] = form.match(/^\p{ASCII}*(\P{ASCII})/u) ?? [];
      if (!prefix || !letter) {
        ranges.set(form, `${form}\u0001`);
        continue;
      }
      const start = prefix.slice(0, -letter.length);
      for (const c of [letter, letter.toUpperCase()]) {
        ranges.set(start + c, `${start}${c}\u{10ffff}`);
      }
    }
  }
  // Drive the join from a short list of ranges. Each range needs one index
  // seek, and even a long list of credits needs just one bound parameter.
  const rows = await db
    .selectDistinct({ id: people.id, name: people.name, slug: people.slug })
    .from(sql`json_each(${JSON.stringify([...ranges])}) as lookup`)
    .crossJoin(people)
    .where(
      sql`lower(${people.name}) >= (lookup.value ->> 0) and lower(${people.name}) < (lookup.value ->> 1)`,
    );
  return rows.filter((p) => keys.has(sameKey(p.name)));
}

/**
 * Only unselected, newly typed names need a lookup. Prepare new people for insertion in
 * the story batch so a failed save cannot leave stray staff entries behind.
 */
export async function preparePeople(db: Db, names: string[]) {
  const wanted = new Map(names.map((name) => [sameKey(name), name]));
  const additions = new Map<string, { name: string; slug: string }>();
  if (wanted.size) {
    const bases = [...wanted.values()].map((name) => slugify(name) || 'person');
    const taken = new Set(
      (await db.select({ slug: people.slug }).from(people).where(inArray(people.slug, bases))).map(
        (p) => p.slug,
      ),
    );
    for (const [key, name] of wanted) {
      const base = slugify(name) || 'person';
      const slug = taken.has(base)
        ? `${base.slice(0, 70)}-${crypto.randomUUID().slice(0, 8)}`
        : base;
      additions.set(key, { name, slug });
      taken.add(slug);
    }
  }
  return additions;
}

/** Someone already on file with exactly this name, ignoring case. */
export async function findPersonByName(db: Db, name: string) {
  const [row] = await peopleByName(db, [name]);
  return row?.id ?? null;
}
