import { eq } from 'drizzle-orm';
import { cleanDoc, docMediaIds, parseEmbedUrl } from '../core/content/validate';
import { sameKey } from '../core/people-search';
import { SLUG, slugify } from '../core/slug';
import { CREDIT_ROLES, nextState, readCredits, readTags } from '../core/stories';
import { canPublish, publishChecks } from '../core/stories-checks';
import type { Db } from '../db/client';
import { peopleByName, preparePeople } from '../db/queries/admin/staff';
import {
  type ExistingStory as Existing,
  existingMediaIds,
  findCreation,
  getStoryForEdit,
  saveStory,
  setStoryState,
  storySlugTaken,
} from '../db/queries/admin/stories';
import type { SignedInEditor } from '../db/queries/auth';
import { getSettings } from '../db/queries/settings';
import { media, people, sections, stories } from '../db/schema';
import { record } from './admin';
import type { StoryPayload } from './admin-schemas';

export type Saved =
  | {
      ok: true;
      id: number;
      slug: string;
      updatedAt: number;
      status: string;
      revision: number;
      resolved: Array<{ id: number; name: string; slug: string }>;
    }
  | {
      ok: false;
      errors: Record<string, string>;
      conflict?: { id: number; by: string | null; revision: number; status: string };
    };

export async function conflict(db: Db, id: number): Promise<Extract<Saved, { ok: false }>> {
  const [row] = await db
    .select({ id: stories.id, revision: stories.revision, status: stories.status, by: people.name })
    .from(stories)
    .leftJoin(people, eq(people.id, stories.updatedByPersonId))
    .where(eq(stories.id, id));
  return { ok: false, errors: {}, conflict: row };
}

// A dropped response must not create a second row or acknowledge later edits.
// The browser retries the original, frozen creation request with the same key.
async function replay(db: Db, key: string): Promise<Saved | null> {
  const prior = await findCreation(db, key);
  if (!prior) return null;
  if (prior.revision !== 1 || prior.status !== 'draft') return conflict(db, prior.id);
  const story = await getStoryForEdit(db, prior.id);
  const resolved =
    story?.credits.map((c) => ({ id: c.personId, name: c.name, slug: c.slug })) ?? [];
  return { ok: true, ...prior, updatedAt: prior.updatedAt.getTime(), resolved };
}

const missingCover = {
  ok: false as const,
  errors: {
    coverId:
      'This cover photo is no longer in the library. Replace or remove it to save your story.',
  },
};

const randomSlug = () => `draft-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;

/** A free address made from the headline: lakapati-basketball-gold, then -2, -3… if taken. */
async function freeSlug(db: Db, base: string, exceptId: number | null) {
  const root = base || randomSlug();
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? root : `${root.slice(0, 76)}-${n}`;
    if (!(await storySlugTaken(db, slug, exceptId))) return slug;
  }
  return randomSlug();
}

/**
 * Saves the editor's payload. Drafts save as they are; a live story keeps its status and
 * date (publishing and scheduling go through `publishStory`). If someone else saved since
 * this editor loaded the story, nothing is saved and the caller is told who.
 */
export async function saveStoryPayload(
  db: Db,
  p: StoryPayload,
  editor: SignedInEditor,
  existing: Existing | null,
): Promise<Saved> {
  if (!existing) {
    if (!p.creationKey || p.revision !== null)
      return { ok: false, errors: { form: 'Start a new draft and try again.' } };
    const created = await replay(db, p.creationKey);
    if (created) return created;
  } else if (
    p.revision !== existing.revision ||
    (p.intent === 'autosave' && existing.status !== 'draft')
  ) {
    return conflict(db, existing.id);
  }
  const errors: Record<string, string> = {};
  const body = cleanDoc(p.body);
  if (!body)
    errors.body = 'The story text couldn’t be read. Copy it somewhere safe and reload the page.';
  const tags = readTags(p.tags.join(','));
  if (!tags.ok) errors.tags = tags.error;
  const video = p.videoUrl ? parseEmbedUrl(p.videoUrl) : null;
  if (p.videoUrl && !video) errors.videoUrl = 'Use a YouTube or Google Drive link.';
  const [section] = await db
    .select({ slug: sections.slug })
    .from(sections)
    .where(eq(sections.id, p.sectionId));
  if (!section) errors.sectionId = 'Choose a section from the list.';

  let slug: string;
  if (p.slugAuto && (!existing || existing.status === 'draft'))
    slug = await freeSlug(db, slugify(p.title) || existing?.slug || '', existing?.id ?? null);
  else {
    slug = p.slug || existing?.slug || randomSlug();
    if (!SLUG.test(slug)) errors.slug = 'Use lowercase letters, numbers and dashes only.';
    else if (await storySlugTaken(db, slug, existing?.id ?? null))
      errors.slug = 'Another story uses this link.';
  }
  if (Object.keys(errors).length || !body || !tags.ok || !section) return { ok: false, errors };

  const entries = CREDIT_ROLES.flatMap((role) => p.credits[role].map((c) => ({ ...c, role })));
  const typed = entries.filter((c) => c.id === null);
  const matched = typed.length
    ? await peopleByName(
        db,
        typed.map((c) => c.name),
      )
    : [];
  const byline = readCredits(entries, matched, existing?.credits);
  if (!byline.ok) return { ok: false, errors: { credits: byline.error } };
  const additions = await preparePeople(
    db,
    byline.credits.filter((c) => c.personId === null).map((c) => c.name),
  );
  const credits = byline.credits.map(({ role, personId, name }) => ({
    role,
    personId,
    slug: personId === null ? additions.get(sameKey(name))?.slug : undefined,
  }));

  const files = docMediaIds(body);
  if (p.coverId) files.push(p.coverId);
  const mediaIds = await existingMediaIds(db, files);
  if (p.coverId && !mediaIds.includes(p.coverId)) return missingCover;
  const currentPin =
    p.pinned === null
      ? null
      : await getSettings(db, { 'home.pinned_story_id': null as number | null });
  const pinned = existing && currentPin?.['home.pinned_story_id'] === existing.id;
  const pin = Boolean(pinned) === p.pinned ? null : currentPin;
  if (pin && !editor.permissions.includes('website')) {
    return { ok: false, errors: { form: 'Ask a website editor to change the top story.' } };
  }
  let saved: Awaited<ReturnType<typeof saveStory>>;
  try {
    saved = await saveStory(
      db,
      existing,
      {
        sectionId: p.sectionId,
        kind: p.kind,
        title: p.title,
        slug,
        dek: p.dek || null,
        body,
        coverId: p.coverId,
        cartoonOnTop: p.cartoonOnTop,
        writerPhoto: p.writerPhoto,
        videoUrl: video?.url ?? null,
        credits,
        newPeople: [...additions.values()],
        tags: tags.tags,
        eventIds: p.eventIds,
        mediaIds,
        shareTitle: p.shareTitle || null,
        shareSummary: p.shareSummary || null,
        personId: editor.person?.id ?? null,
        creationKey: p.creationKey,
        intent: p.intent,
        pinned: pin ? p.pinned : null,
      },
      editor.id,
      section.slug,
    );
  } catch (error) {
    // A competing request can commit after the initial read and before our batch.
    if (existing) {
      const latest = await conflict(db, existing.id);
      if (
        latest.conflict?.revision !== existing.revision ||
        (p.intent === 'autosave' && latest.conflict?.status !== 'draft')
      )
        return latest;
    } else if (p.creationKey) {
      const created = await replay(db, p.creationKey);
      if (created) return created;
    }
    if (p.coverId && !(await existingMediaIds(db, [p.coverId])).length) return missingCover;
    throw error;
  }
  const { id, status, updatedAt, revision, createdPeople } = saved;
  if (pin) {
    await record(editor, {
      action: 'update',
      entityType: 'home',
      entityId: id,
      summary: p.pinned ? `Pinned “${p.title}” as the top story` : `Unpinned “${p.title}”`,
      undo: { kind: 'settings', before: pin },
    });
  }
  if (!existing) {
    await record(editor, {
      action: 'create',
      entityType: 'story',
      entityId: id,
      summary: `Started “${p.title || 'Untitled draft'}”`,
    });
  }
  const resolved = [...createdPeople, ...matched];
  return { ok: true, id, slug, status, updatedAt: updatedAt.getTime(), revision, resolved };
}

/** The checks shown in “Before you publish”, for a saved story. */
export async function checksFor(db: Db, story: Existing) {
  const [cover] = story.coverId
    ? await db.select({ alt: media.alt }).from(media).where(eq(media.id, story.coverId))
    : [];
  return publishChecks({
    title: story.title,
    sectionId: story.sectionId,
    slug: story.slug,
    body: story.body,
    writers: story.credits.filter((c) => c.role === 'writer' || c.role === 'artist').length,
    cover: cover ? { alt: cover.alt } : null,
    needsText: !['cartoon', 'photo', 'video'].includes(story.kind),
  });
}

/** Publishes now, or schedules for `at`. Refused while “Before you publish” lists a problem. */
export async function publishStory(
  db: Db,
  story: Existing,
  editor: SignedInEditor,
  at: Date | null,
) {
  const checks = await checksFor(db, story);
  if (!canPublish(checks)) return { ok: false as const, checks };
  const now = new Date();
  const next = nextState(story, 'publish', at, now);
  const changed = await setStoryState(
    db,
    story.id,
    next.status,
    next.publishedAt,
    story.revision,
    editor.person?.id ?? null,
  );
  if (!changed) return conflict(db, story.id);
  await record(editor, {
    action: next.status === 'scheduled' ? 'schedule' : 'publish',
    entityType: 'story',
    entityId: story.id,
    summary: `${next.status === 'scheduled' ? 'Scheduled' : 'Published'} “${story.title}”`,
    undo: {
      kind: 'story-state',
      storyId: story.id,
      status: story.status,
      publishedAt: story.publishedAt?.toISOString() ?? null,
    },
  });
  return { ok: true as const, status: next.status, publishedAt: next.publishedAt };
}

/** Moves a story back to drafts or archives it, with an undo. */
export async function changeStoryState(
  db: Db,
  story: Existing,
  editor: SignedInEditor,
  intent: 'unpublish' | 'archive' | 'restore',
) {
  const next = nextState(story, intent, null, new Date());
  const changed = await setStoryState(
    db,
    story.id,
    next.status,
    next.publishedAt,
    story.revision,
    editor.person?.id ?? null,
  );
  if (!changed) return conflict(db, story.id);
  const VERB = { unpublish: 'Moved to drafts', archive: 'Archived', restore: 'Restored' };
  await record(editor, {
    action: intent,
    entityType: 'story',
    entityId: story.id,
    summary: `${VERB[intent]} “${story.title}”`,
    undo: {
      kind: 'story-state',
      storyId: story.id,
      status: story.status,
      publishedAt: story.publishedAt?.toISOString() ?? null,
    },
  });
  return { ok: true as const, revision: changed.revision };
}
