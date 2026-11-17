import { and, desc, eq, isNull } from 'drizzle-orm';
import { boardOrder, boardYear, schoolYearOf } from '../../core/people';
import type { Db } from '../client';
import { media, people, staffTerms } from '../schema';

/**
 * The editorial board /about shows, in board order: the year asked for, else this school
 * year's, else the last one. `others` are the other years with a board, newest first.
 */
export async function getEditorialBoard(db: Db, asked: string | null = null) {
  const onBoard = and(eq(staffTerms.onBoard, true), isNull(people.archivedAt));
  const years = await db
    .selectDistinct({ year: staffTerms.schoolYear })
    .from(staffTerms)
    .innerJoin(people, eq(people.id, staffTerms.personId))
    .where(onBoard);
  const { year, others } = boardYear(
    years.map((y) => y.year),
    schoolYearOf(new Date()),
    asked,
  );
  if (!year) return { year: null, others, members: [] };
  const members = await db
    .select({
      name: people.name,
      slug: people.slug,
      position: staffTerms.position,
      course: staffTerms.course,
      sort: staffTerms.sort,
      hasProfile: people.hasProfile,
      photoKey: media.key,
    })
    .from(staffTerms)
    .innerJoin(people, eq(people.id, staffTerms.personId))
    .leftJoin(media, eq(media.id, people.photoId))
    .where(and(eq(staffTerms.schoolYear, year), onBoard));
  return { year, others, members: boardOrder(members) };
}

/** A person's profile: who they are and every position they've held. Null if they have none. */
export async function getPerson(db: Db, slug: string) {
  const [person] = await db
    .select({
      id: people.id,
      name: people.name,
      slug: people.slug,
      bio: people.bio,
      photoKey: media.key,
    })
    .from(people)
    .leftJoin(media, eq(media.id, people.photoId))
    .where(and(eq(people.slug, slug), eq(people.hasProfile, true)))
    .limit(1);
  if (!person) return null;
  const terms = await db
    .select({ schoolYear: staffTerms.schoolYear, position: staffTerms.position })
    .from(staffTerms)
    .where(eq(staffTerms.personId, person.id))
    .orderBy(desc(staffTerms.schoolYear));
  return { ...person, terms };
}
