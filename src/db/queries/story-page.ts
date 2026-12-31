import { and, eq, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Doc } from '../../core/content/doc';
import type { Db } from '../client';
import { media, people, sections, stories, storyAuthors, storyTags, tags } from '../schema';
import { listShelf } from './home';
import { liveStory } from './live';
import { getSection, listNewest } from './stories';

export type Credit = {
  name: string;
  slug: string;
  role: 'writer' | 'photographer' | 'artist' | 'editor';
  photoKey: string | null;
  hasProfile: boolean;
};

/**
 * A published story with everything its page shows, or null. `section.parentSlug` is the
 * slug of the top-level section it belongs to: its parent's, or its own if it has none.
 */
export async function getStoryPage(db: Db, slug: string) {
  return readStory(db, and(eq(stories.slug, slug), liveStory));
}

/** Only for the protected editor preview. Drafts have no public address. */
export async function getStoryPreview(db: Db, id: number) {
  return readStory(db, eq(stories.id, id));
}

async function readStory(db: Db, where: SQL | undefined) {
  const parent = alias(sections, 'parent_section');
  const [row] = await db
    .select({
      story: stories,
      section: { id: sections.id, name: sections.name, slug: sections.slug },
      parentSlug: parent.slug,
      childIds: sql<
        string | null
      >`(SELECT group_concat(id) FROM sections AS child WHERE child.parent_id = ${sections.id} AND child.archived_at IS NULL)`,
      cover: {
        key: media.key,
        alt: media.alt,
        caption: media.caption,
        creditText: media.creditText,
        width: media.width,
        height: media.height,
        focalX: media.focalX,
        focalY: media.focalY,
      },
    })
    .from(stories)
    .innerJoin(sections, eq(sections.id, stories.sectionId))
    .leftJoin(parent, eq(parent.id, sections.parentId))
    .leftJoin(media, eq(media.id, stories.coverId))
    .where(where)
    .limit(1);
  if (!row) return null;

  const [credits, storyTagRows] = await Promise.all([
    db
      .select({
        name: people.name,
        slug: people.slug,
        hasProfile: people.hasProfile,
        role: storyAuthors.role,
        photoKey: media.key,
      })
      .from(storyAuthors)
      .innerJoin(people, eq(people.id, storyAuthors.personId))
      .leftJoin(media, eq(media.id, people.photoId))
      .where(eq(storyAuthors.storyId, row.story.id))
      .orderBy(storyAuthors.sort),
    db
      .select({ name: tags.name, slug: tags.slug })
      .from(storyTags)
      .innerJoin(tags, eq(tags.id, storyTags.tagId))
      .where(eq(storyTags.storyId, row.story.id)),
  ]);

  return {
    ...row.story,
    body: row.story.body as Doc,
    section: {
      ...row.section,
      parentSlug: row.parentSlug ?? row.section.slug,
      childIds: row.childIds ? row.childIds.split(',').map(Number) : [],
    },
    cover: row.cover?.key ? { ...row.cover, key: row.cover.key } : null,
    credits: credits as Credit[],
    tags: storyTagRows,
  };
}

export type StoryPage = NonNullable<Awaited<ReturnType<typeof getStoryPage>>>;

/** The article, Latest, Read next and the desk rail never repeat a story. */
export async function listBesideStory(
  db: Db,
  story: { id: number; section: { id: number; childIds: number[] } },
) {
  const [latest, sports, features, issues] = await Promise.all([
    listNewest(db, { exclude: [story.id], limit: 5 }),
    getSection(db, 'sports'),
    getSection(db, 'features'),
    listShelf(db, 2),
  ]);
  const exclude = [story.id, ...latest.map((s) => s.id)];
  // Fetch up to three spare cards in each desk so Read next can take precedence in one round.
  const desk = (section: typeof sports) =>
    section
      ? listNewest(db, {
          sectionIds: [section.id, ...section.children.map((c) => c.id)],
          exclude,
          limit: 5,
        })
      : [];
  const [next, sportCards, featureCards] = await Promise.all([
    listNewest(db, {
      sectionIds: [story.section.id, ...story.section.childIds],
      exclude,
      limit: 3,
    }),
    desk(sports),
    desk(features),
  ]);
  const seen = new Set(next.map((s) => s.id));
  const desks = [
    { section: sports, cards: sportCards },
    { section: features, cards: featureCards },
  ].flatMap(({ section, cards }) => {
    const items = cards.filter((s) => !seen.has(s.id)).slice(0, 2);
    if (!section || !items.length) return [];
    for (const item of items) seen.add(item.id);
    return [{ title: section.name, slug: section.slug, items }];
  });
  return { latest, next, desks, issues };
}
