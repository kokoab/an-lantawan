import { and, desc, eq, inArray, isNotNull, isNull, lte, ne, or } from 'drizzle-orm';
import type { Doc } from '../../core/content/doc';
import { leadExcerpt } from '../../core/content/excerpt';
import { readingMinutes } from '../../core/content/reading';
import { settingDefaults } from '../../core/settings';
import { manilaDay } from '../../core/sportsfest/display';
import type { Db } from '../client';
import { issues, media, sections, stories, storyTags, tags } from '../schema';
import { getSettings } from './settings';
import { getBody, getSummary, listNewest, listWriters, type StorySummary } from './stories';

const SHOWN = {
  latest: 5,
  cartoons: 3,
  news: 3,
  features: 4,
  sports: 4,
  opinion: 3,
  explainers: 1,
};

/** A shelf needs only published issues with an actual cover, without archive paging or PDF metadata. */
export function listShelf(db: Db, limit: number) {
  return db
    .select({
      id: issues.id,
      kind: issues.kind,
      title: issues.title,
      slug: issues.slug,
      publishedOn: issues.publishedOn,
      pages: issues.pages,
      coverKey: media.key,
    })
    .from(issues)
    .innerJoin(media, eq(media.id, issues.coverId))
    .where(and(isNull(issues.archivedAt), lte(issues.publishedOn, manilaDay(new Date()))))
    .orderBy(desc(issues.publishedOn), desc(issues.id))
    .limit(limit);
}

/** The first `count` stories not seen yet, which are then marked as seen. */
function takeUnseen(list: StorySummary[], seen: Set<number>, count: number) {
  const taken: StorySummary[] = [];
  for (const story of list) {
    if (taken.length === count) break;
    if (seen.has(story.id)) continue;
    seen.add(story.id);
    taken.push(story);
  }
  return taken;
}

export function listDesks(db: Db) {
  return db
    .select({
      id: sections.id,
      parentId: sections.parentId,
      slug: sections.slug,
      name: sections.name,
    })
    .from(sections)
    .where(isNull(sections.archivedAt));
}

type Desks = Awaited<ReturnType<typeof listDesks>>;

export function deskSections(desks: Desks, slug: string) {
  const section = desks.find((s) => s.slug === slug);
  return section
    ? desks.filter((s) => s.id === section.id || s.parentId === section.id).map((s) => s.id)
    : [];
}

export function listCartoons(db: Db, desks: Desks, exclude: number[]) {
  const sectionIds = deskSections(desks, 'opinion');
  if (!sectionIds.length) return [];
  // The WordPress importer set cartoonOnTop on every Opinion cover. For those records
  // editors confirm the artwork by adding the “Editorial cartoon” tag in the story editor.
  const confirmed = db
    .select({ id: storyTags.storyId })
    .from(storyTags)
    .innerJoin(tags, eq(tags.id, storyTags.tagId))
    .where(eq(tags.slug, 'editorial-cartoon'));
  return listNewest(db, {
    sectionIds,
    where: and(
      eq(stories.cartoonOnTop, true),
      inArray(stories.kind, ['opinion', 'editorial', 'cartoon']),
      isNotNull(stories.coverId),
      or(isNull(stories.wpId), inArray(stories.id, confirmed)),
    ),
    exclude,
    limit: SHOWN.cartoons,
  });
}

/** Reserve the pin and Latest before selecting cartoons, so neither can be displaced by the strip. */
export async function getHomepage(db: Db, override?: { pinnedId: number | null }) {
  const [copy, pool, desks, shelf] = await Promise.all([
    getSettings(db, {
      ...settingDefaults('page.explainers.intro'),
      'home.sportsfest_banner': true,
      'home.pinned_story_id': null as number | null,
    }),
    listNewest(db, { limit: 1 + SHOWN.latest }),
    listDesks(db),
    listShelf(db, 4),
  ]);

  const pinnedId = override ? override.pinnedId : copy['home.pinned_story_id'];
  const pinned = pinnedId
    ? (pool.find((s) => s.id === pinnedId) ?? (await getSummary(db, pinnedId)))
    : null;
  const lead = pinned ?? pool[0] ?? null;
  const latest = pool.filter((s) => s.id !== lead?.id).slice(0, SHOWN.latest);
  const seen = new Set([lead, ...latest].flatMap((s) => (s ? [s.id] : [])));
  const exclude = [...seen];

  // Fetch each section family from its date indexes. Only Opinion overlaps the cartoon strip.
  const desk = (slug: string) => desks.find((s) => s.slug === slug);
  const family = (slug: string, limit: number) => {
    const sectionIds = deskSections(desks, slug);
    if (!sectionIds.length) return [];
    return listNewest(db, { sectionIds, where: ne(stories.kind, 'explainer'), exclude, limit });
  };
  const [strip, newsList, featureList, sportsList, opinionList, explainerList, leadBody] =
    await Promise.all([
      listCartoons(db, desks, exclude),
      family('news', SHOWN.news),
      family('features', SHOWN.features),
      family('sports', SHOWN.sports),
      family('opinion', SHOWN.opinion + SHOWN.cartoons),
      listNewest(db, {
        where: eq(stories.kind, 'explainer'),
        exclude,
        limit: SHOWN.explainers,
      }),
      lead ? getBody(db, lead.id) : null,
    ]);
  const cartoons = takeUnseen(strip, seen, SHOWN.cartoons);
  const news = takeUnseen(newsList, seen, SHOWN.news);
  const features = takeUnseen(featureList, seen, SHOWN.features);
  const sports = takeUnseen(sportsList, seen, SHOWN.sports);
  const opinion = takeUnseen(opinionList, seen, SHOWN.opinion);
  const explainers = takeUnseen(explainerList, seen, SHOWN.explainers);
  const writers = await listWriters(
    db,
    [lead, ...opinion].flatMap((s) => (s ? [s.id] : [])),
  );

  return {
    lead,
    leadWriters: lead ? (writers.get(lead.id)?.names ?? []) : [],
    leadMinutes: leadBody ? readingMinutes(leadBody as Doc) : null,
    leadExcerpt: lead ? leadExcerpt(lead.dek, (leadBody as Doc | null) ?? null) : null,
    latest,
    cartoons,
    news,
    features,
    sports,
    explainers,
    shelf,
    opinion: opinion.map((s) => ({ ...s, writers: writers.get(s.id)?.names ?? [] })),
    titles: {
      news: desk('news')?.name,
      features: desk('features')?.name,
      sports: desk('sports')?.name,
      opinion: desk('opinion')?.name,
    },
    explainerIntro: copy['page.explainers.intro'],
    sportsfestBanner: copy['home.sportsfest_banner'],
  };
}
