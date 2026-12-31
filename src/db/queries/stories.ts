import { and, count, desc, eq, inArray, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { media, people, sections, stories, storyAuthors, storyTags, tags } from '../schema';
import { liveStory } from './live';

/** What a story card or list item needs. */
export interface StorySummary {
  id: number;
  kind: (typeof stories.$inferSelect)['kind'];
  title: string;
  slug: string;
  dek: string | null;
  publishedAt: Date | null;
  section: { name: string; slug: string };
  cover: {
    key: string;
    alt: string | null;
    focalX: number;
    focalY: number;
    width: number | null;
    height: number | null;
  } | null;
}

const summaryColumns = {
  id: stories.id,
  kind: stories.kind,
  title: stories.title,
  slug: stories.slug,
  dek: stories.dek,
  publishedAt: stories.publishedAt,
  sectionName: sections.name,
  sectionSlug: sections.slug,
  coverKey: media.key,
  coverAlt: media.alt,
  focalX: media.focalX,
  focalY: media.focalY,
  coverWidth: media.width,
  coverHeight: media.height,
};

type SummaryRow = {
  [K in keyof typeof summaryColumns]: (typeof summaryColumns)[K]['_']['data'] | null;
};

function toSummary(r: SummaryRow): StorySummary {
  return {
    id: r.id as number,
    kind: r.kind as StorySummary['kind'],
    title: r.title as string,
    slug: r.slug as string,
    dek: r.dek,
    publishedAt: r.publishedAt,
    section: { name: r.sectionName as string, slug: r.sectionSlug as string },
    cover: r.coverKey
      ? {
          key: r.coverKey,
          alt: r.coverAlt,
          focalX: r.focalX ?? 0.5,
          focalY: r.focalY ?? 0.5,
          width: r.coverWidth,
          height: r.coverHeight,
        }
      : null,
  };
}

const published = liveStory;

/** Newest first. The ID breaks ties, so a page never repeats or skips a story. */
const newestFirst = [desc(stories.publishedAt), desc(stories.id)] as const;

/**
 * The select behind every story card and list. Sections are LEFT JOINed on purpose: every
 * story has one, so the rows are the same as with an inner join, but SQLite never moves a
 * left-joined table in front of the one it joins to. That keeps `stories` as the outer loop,
 * walking its date index and stopping at the limit. With an inner join SQLite starts from
 * the handful of sections and reads and sorts every live story.
 */
function selectSummaries(db: Db) {
  return db
    .select(summaryColumns)
    .from(stories)
    .leftJoin(sections, eq(sections.id, stories.sectionId))
    .leftJoin(media, eq(media.id, stories.coverId));
}

/**
 * The WHERE for stories that meet `conditions` and sit in any of these sections (no sections
 * means all of them). A family of sections is matched by taking each one's newest `take`
 * stories from its index and joining them, so a section with thousands of stories is
 * never read whole and sorted. `conditions` go inside each section's list, so the newest
 * ones it keeps are ones the page can use.
 */
function whereInSections(sectionIds: number[], take: number, conditions: SQL | undefined) {
  if (sectionIds.length === 0) return conditions;
  if (sectionIds.length === 1) return and(conditions, eq(stories.sectionId, sectionIds[0]));
  const newestIn = (sectionId: number) =>
    sql`SELECT id FROM (SELECT ${stories.id} AS id FROM ${stories} WHERE ${and(conditions, eq(stories.sectionId, sectionId))} ORDER BY ${stories.publishedAt} DESC, ${stories.id} DESC LIMIT ${take})`;
  return sql`${stories.id} IN (${sql.join(sectionIds.map(newestIn), sql` UNION ALL `)})`;
}

/** A section and the IDs of its subsections, or null if there is no such live section. */
export async function getSection(db: Db, slug: string) {
  const rows = await db
    .select()
    .from(sections)
    .where(
      and(
        isNull(sections.archivedAt),
        or(
          eq(sections.slug, slug),
          eq(sections.parentId, sql`(SELECT id FROM sections WHERE slug = ${slug})`),
        ),
      ),
    )
    .orderBy(sections.sort);
  const section = rows.find((r) => r.slug === slug);
  if (!section) return null;
  const children = rows
    .filter((r) => r.parentId === section.id)
    .map((r) => ({ id: r.id, name: r.name, slug: r.slug }));
  return { ...section, children };
}

/** Top-level sections in menu order, for filters and links. */
export async function listTopSections(db: Db) {
  return db
    .select({ id: sections.id, name: sections.name, slug: sections.slug })
    .from(sections)
    .where(and(isNull(sections.parentId), isNull(sections.archivedAt)))
    .orderBy(sections.sort);
}

/**
 * Published stories, newest first. Page 1 starts with a lead story followed by a grid;
 * later pages are grid only. `sectionIds` empty means every section; `kind` narrows to one kind.
 */
export async function listStories(
  db: Db,
  {
    sectionIds,
    kind,
    page,
    perPage,
  }: { sectionIds: number[]; kind?: StorySummary['kind']; page: number; perPage: number },
) {
  const isKind = kind ? eq(stories.kind, kind) : undefined;
  const leadCount = 1;
  const offset = page === 1 ? 0 : leadCount + (page - 1) * perPage;
  const limit = page === 1 ? leadCount + perPage : perPage;

  const [[{ total }], rows] = await Promise.all([
    db
      .select({ total: count() })
      .from(stories)
      .where(
        and(
          published,
          isKind,
          sectionIds.length ? inArray(stories.sectionId, sectionIds) : undefined,
        ),
      ),
    selectSummaries(db)
      .where(whereInSections(sectionIds, offset + limit, and(published, isKind)))
      .orderBy(...newestFirst)
      .limit(limit)
      .offset(offset),
  ]);

  const items = rows.map(toSummary);
  const pages = Math.max(1, Math.ceil(Math.max(0, total - leadCount) / perPage));
  return {
    lead: page === 1 ? (items[0] ?? null) : null,
    grid: page === 1 ? items.slice(1) : items,
    total,
    pages,
  };
}

/**
 * Newest published stories matching `where`, in `sectionIds` if given (a section and its
 * subsections), skipping the IDs already shown on the page.
 */
export async function listNewest(
  db: Db,
  {
    where,
    sectionIds = [],
    exclude = [],
    limit,
  }: { where?: SQL; sectionIds?: number[]; exclude?: number[]; limit: number },
) {
  const notShown = exclude.length ? notInArray(stories.id, exclude) : undefined;
  const rows = await selectSummaries(db)
    .where(whereInSections(sectionIds, limit, and(published, where, notShown)))
    .orderBy(...newestFirst)
    .limit(limit);
  return rows.map(toSummary);
}

/** A published story by ID, as a summary. */
export async function getSummary(db: Db, id: number) {
  const [row] = await listNewest(db, { where: eq(stories.id, id), limit: 1 });
  return row ?? null;
}

/** Writer names for each story, in byline order, with the first writer's photo that has one. */
export async function listWriters(db: Db, storyIds: number[]) {
  const out = new Map<number, { names: string[]; photoKey: string | null }>();
  if (!storyIds.length) return out;
  const rows = await db
    .select({ storyId: storyAuthors.storyId, name: people.name, photoKey: media.key })
    .from(storyAuthors)
    .innerJoin(people, eq(people.id, storyAuthors.personId))
    .leftJoin(media, eq(media.id, people.photoId))
    .where(and(inArray(storyAuthors.storyId, storyIds), eq(storyAuthors.role, 'writer')))
    .orderBy(storyAuthors.sort);
  for (const r of rows) {
    const story = out.get(r.storyId) ?? { names: [], photoKey: null };
    story.names.push(r.name);
    story.photoKey ??= r.photoKey;
    out.set(r.storyId, story);
  }
  return out;
}

/** Only read published body text for reading time and lead excerpts. */
export async function getBody(db: Db, id: number) {
  const [row] = await db
    .select({ body: stories.body })
    .from(stories)
    .where(and(eq(stories.id, id), liveStory))
    .limit(1);
  return row?.body ?? null;
}

/** The full-text index joined to stories by row ID, so every match is ranked once. */
const ftsJoin = sql`stories_fts`;
const ftsRowIsStory = sql`stories_fts.rowid = ${stories.id}`;

/**
 * Published stories matching a full-text query, best matches first, then newest. One join
 * ranks each match once; a rank looked up per row took seconds at 10,000 stories.
 */
export async function searchStories(
  db: Db,
  {
    fts,
    sectionIds,
    page,
    perPage,
  }: { fts: string; sectionIds: number[]; page: number; perPage: number },
) {
  const where = and(
    sql`stories_fts MATCH ${fts}`,
    published,
    sectionIds.length ? inArray(stories.sectionId, sectionIds) : undefined,
  );
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(stories).innerJoin(ftsJoin, ftsRowIsStory).where(where),
    selectSummaries(db)
      .innerJoin(ftsJoin, ftsRowIsStory)
      .where(where)
      .orderBy(sql`stories_fts.rank`, ...newestFirst)
      .limit(perPage)
      .offset((page - 1) * perPage),
  ]);
  return { stories: rows.map(toSummary), total, pages: Math.max(1, Math.ceil(total / perPage)) };
}

/** Stories a person is credited on, newest first, and the sections they appear in. */
export async function listStoriesBy(
  db: Db,
  personId: number,
  { page, perPage }: { page: number; perPage: number },
) {
  const credited = sql`${stories.id} IN (SELECT ${storyAuthors.storyId} FROM ${storyAuthors} WHERE ${storyAuthors.personId} = ${personId})`;
  const where = and(published, credited);
  const [[{ total }], rows, sectionRows, first] = await Promise.all([
    db.select({ total: count() }).from(stories).where(where),
    selectSummaries(db)
      .where(where)
      .orderBy(...newestFirst)
      .limit(perPage)
      .offset((page - 1) * perPage),
    db
      .selectDistinct({ name: sections.name })
      .from(stories)
      .innerJoin(sections, eq(sections.id, stories.sectionId))
      .where(where),
    db
      .select({ at: stories.publishedAt })
      .from(stories)
      .where(where)
      .orderBy(stories.publishedAt)
      .limit(1),
  ]);
  return {
    stories: rows.map(toSummary),
    total,
    pages: Math.max(1, Math.ceil(total / perPage)),
    sections: sectionRows.map((s) => s.name),
    firstAt: first[0]?.at ?? null,
  };
}

/** A tag by its slug, or null. */
export async function getTagBySlug(db: Db, slug: string) {
  const [tag] = await db
    .select({ id: tags.id, name: tags.name, slug: tags.slug })
    .from(tags)
    .where(eq(tags.slug, slug))
    .limit(1);
  return tag ?? null;
}

/** Published stories carrying a tag, newest first. */
export async function listStoriesByTag(
  db: Db,
  tagId: number,
  { page, perPage }: { page: number; perPage: number },
) {
  const tagged = sql`${stories.id} IN (SELECT ${storyTags.storyId} FROM ${storyTags} WHERE ${storyTags.tagId} = ${tagId})`;
  const where = and(published, tagged);
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(stories).where(where),
    selectSummaries(db)
      .where(where)
      .orderBy(...newestFirst)
      .limit(perPage)
      .offset((page - 1) * perPage),
  ]);
  return { stories: rows.map(toSummary), total, pages: Math.max(1, Math.ceil(total / perPage)) };
}
