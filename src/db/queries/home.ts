import { eq, inArray } from 'drizzle-orm';
import type { Doc } from '../../core/content/doc';
import { leadExcerpt } from '../../core/content/excerpt';
import { readingMinutes } from '../../core/content/reading';
import type { Db } from '../client';
import { stories } from '../schema';
import { listIssues } from './issues';
import { getSettings } from './settings';
import { getBody, getSection, getSummary, listNewest, listWriters } from './stories';

async function sectionIds(db: Db, slug: string) {
  const s = await getSection(db, slug);
  return s ? [s.id, ...s.children.map((c) => c.id)] : [];
}

/**
 * Everything the homepage shows. The lead is the pinned story, or the newest one if
 * nothing is pinned; every later block skips stories already shown above it. The admin
 * preview passes the pin it hasn't saved yet.
 */
export async function getHomepage(db: Db, override?: { pinnedId: number | null }) {
  const pinnedId = override
    ? override.pinnedId
    : (await getSettings(db, { 'home.pinned_story_id': null as number | null }))[
        'home.pinned_story_id'
      ];
  const pinned = pinnedId ? await getSummary(db, pinnedId) : null;
  const newest = await listNewest(db, { limit: 6, exclude: pinned ? [pinned.id] : [] });
  const lead = pinned ?? newest[0] ?? null;
  const latest = newest.filter((s) => s.id !== lead?.id).slice(0, 5);
  const shown = [lead, ...latest].filter(Boolean).map((s) => (s as { id: number }).id);

  // Below the lead and Latest, in page order: nine more stories, three features, opinion,
  // then three explainers. Each block leaves out what is already shown above it.
  const [more, featureIds, opinionIds, latestIssue] = await Promise.all([
    listNewest(db, { exclude: shown, limit: 9 }),
    sectionIds(db, 'features'),
    sectionIds(db, 'opinion'),
    listIssues(db, { kind: null, offset: 0, limit: 1 }).then((r) => r.issues[0] ?? null),
  ]);
  shown.push(...more.map((s) => s.id));
  const features = featureIds.length
    ? await listNewest(db, {
        where: inArray(stories.sectionId, featureIds),
        exclude: shown,
        limit: 3,
      })
    : [];
  shown.push(...features.map((s) => s.id));
  const [opinion, letters, leadBody] = await Promise.all([
    opinionIds.length
      ? listNewest(db, {
          where: inArray(stories.sectionId, opinionIds),
          exclude: shown,
          limit: 4,
        })
      : [],
    listNewest(db, { where: eq(stories.kind, 'letter'), limit: 2 }),
    lead ? getBody(db, lead.id) : null,
  ]);
  shown.push(...opinion.map((s) => s.id));
  const [explainers, writers] = await Promise.all([
    listNewest(db, { where: eq(stories.kind, 'explainer'), exclude: shown, limit: 3 }),
    listWriters(
      db,
      opinion.map((s) => s.id),
    ),
  ]);

  return {
    lead,
    leadMinutes: leadBody ? readingMinutes(leadBody as Doc) : null,
    leadExcerpt: lead ? leadExcerpt(lead.dek, (leadBody as Doc | null) ?? null) : null,
    latest,
    more,
    features,
    explainers,
    latestIssue,
    opinion: opinion.map((s) => ({
      ...s,
      writers: writers.get(s.id)?.names ?? [],
      writerPhoto: writers.get(s.id)?.photoKey ?? null,
    })),
    letters,
  };
}
