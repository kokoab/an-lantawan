import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  like,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { describeChange } from '../../../core/content/diff';
import type { Doc } from '../../../core/content/doc';
import { docMediaIds } from '../../../core/content/validate';
import { slugify } from '../../../core/slug';
import { CREDIT_ROLES, isLive } from '../../../core/stories';
import { type Query, runBatch } from '../../batch';
import type { Db } from '../../client';
import {
  editors,
  events,
  media,
  people,
  redirects,
  sections,
  settings,
  sportsfests,
  stories,
  storyAuthors,
  storyEvents,
  storyMedia,
  storyPresence,
  storyTags,
  storyVersions,
  tags,
} from '../../schema';
import { liveStory } from '../live';

type StoryRow = typeof stories.$inferSelect;
export type StoryStatus = StoryRow['status'];
export type StoryKind = StoryRow['kind'];
export type CreditRole = (typeof storyAuthors.$inferSelect)['role'];

export const waitingSchedule = and(
  eq(stories.status, 'scheduled'),
  or(isNull(stories.publishedAt), gt(stories.publishedAt, sql`unixepoch()`)),
);

/** Stories for the admin list, newest edits first. */
export async function listAdminStories(
  db: Db,
  f: {
    status: StoryStatus | null;
    sectionId: number | null;
    kind: StoryKind | null;
    q: string;
    page: number;
    perPage: number;
  },
) {
  const words = f.q.split(/\s+/).filter(Boolean).slice(0, 6);
  const where = and(
    f.status === 'published'
      ? liveStory
      : f.status === 'scheduled'
        ? waitingSchedule
        : f.status
          ? eq(stories.status, f.status)
          : undefined,
    f.sectionId ? eq(stories.sectionId, f.sectionId) : undefined,
    f.kind ? eq(stories.kind, f.kind) : undefined,
    ...words.map((w) => like(stories.title, `%${w}%`)),
  );
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(stories).where(where),
    db
      .select({
        id: stories.id,
        title: stories.title,
        status: stories.status,
        kind: stories.kind,
        publishedAt: stories.publishedAt,
        updatedAt: stories.updatedAt,
        section: sections.name,
        coverKey: media.key,
        author: sql<string | null>`(
          select ${people.name} from ${storyAuthors}
          join ${people} on ${people.id} = ${storyAuthors.personId}
          where ${storyAuthors.storyId} = ${stories.id}
          order by ${storyAuthors.sort} limit 1
        )`,
      })
      .from(stories)
      .innerJoin(sections, eq(sections.id, stories.sectionId))
      .leftJoin(media, eq(media.id, stories.coverId))
      .where(where)
      .orderBy(desc(stories.updatedAt), desc(stories.id))
      .limit(f.perPage)
      .offset((f.page - 1) * f.perPage),
  ]);
  const now = new Date();
  return {
    rows: rows.map((s) => (isLive(s, now) ? { ...s, status: 'published' as const } : s)),
    total,
    pages: Math.max(1, Math.ceil(total / f.perPage)),
  };
}

/** A story with everything its edit form shows. */
export async function getStoryForEdit(db: Db, id: number) {
  const [story] = await db.select().from(stories).where(eq(stories.id, id)).limit(1);
  if (!story) return null;
  const [credits, tagRows, eventRows, cover, section, files] = await Promise.all([
    db
      .select({
        personId: storyAuthors.personId,
        role: storyAuthors.role,
        name: people.name,
        slug: people.slug,
        sort: storyAuthors.sort,
      })
      .from(storyAuthors)
      .innerJoin(people, eq(people.id, storyAuthors.personId))
      .where(eq(storyAuthors.storyId, id))
      .orderBy(asc(storyAuthors.sort)),
    db
      .select({ name: tags.name, id: tags.id, slug: tags.slug })
      .from(storyTags)
      .innerJoin(tags, eq(tags.id, storyTags.tagId))
      .where(eq(storyTags.storyId, id)),
    db
      .select({ eventId: storyEvents.eventId })
      .from(storyEvents)
      .where(eq(storyEvents.storyId, id)),
    story.coverId
      ? db
          .select({ id: media.id, key: media.key, alt: media.alt })
          .from(media)
          .where(eq(media.id, story.coverId))
      : [],
    db.select({ slug: sections.slug }).from(sections).where(eq(sections.id, story.sectionId)),
    db.select({ id: storyMedia.mediaId }).from(storyMedia).where(eq(storyMedia.storyId, id)),
  ]);
  return {
    ...story,
    body: story.body as Doc,
    sectionSlug: section[0]?.slug ?? '',
    credits,
    tagRows,
    mediaIds: files.map((f) => f.id),
    tags: tagRows.map((t) => t.name),
    eventIds: eventRows.map((e) => e.eventId),
    cover: cover[0] ? { ...cover[0], alt: cover[0].alt ?? '' } : null,
  };
}

export async function storySlugTaken(db: Db, slug: string, exceptId: number | null) {
  const [row] = await db.select({ id: stories.id }).from(stories).where(eq(stories.slug, slug));
  return row !== undefined && row.id !== exceptId;
}

/** Sportsfest events stories can be linked to, newest Sportsfest first. */
export async function listEventChoices(db: Db) {
  return db
    .select({ id: events.id, name: events.name, year: sportsfests.year })
    .from(events)
    .innerJoin(sportsfests, eq(sportsfests.id, events.sportsfestId))
    .orderBy(desc(sportsfests.year), asc(events.name));
}

/** Which of these media IDs really exist, so a story can't point at a missing file. */
export async function existingMediaIds(db: Db, ids: number[]) {
  if (!ids.length) return [];
  const rows = await db
    .select({ id: media.id })
    .from(media)
    .where(sql`${media.id} in (select value from json_each(${JSON.stringify(ids)}))`);
  return rows.map((r) => r.id);
}

export type ExistingStory = NonNullable<Awaited<ReturnType<typeof getStoryForEdit>>>;

export interface StoryInput {
  sectionId: number;
  kind: StoryKind;
  title: string;
  slug: string;
  dek: string | null;
  body: Doc;
  coverId: number | null;
  cartoonOnTop: boolean;
  writerPhoto: boolean;
  videoUrl: string | null;
  credits: Array<{ personId: number | null; slug?: string; role: CreditRole }>;
  newPeople: Array<{ name: string; slug: string }>;
  tags: string[];
  eventIds: number[];
  mediaIds: number[];
  shareTitle: string | null;
  shareSummary: string | null;
  personId: number | null;
  creationKey: string | null;
  intent: 'autosave' | 'save';
  pinned: boolean | null;
}

const VERSION_MINUTES = 10;
const tagSlug = (name: string) => slugify(name).slice(0, 60);
const receipt = {
  id: stories.id,
  revision: stories.revision,
  updatedAt: stories.updatedAt,
  slug: stories.slug,
  status: stories.status,
};

export async function findCreation(db: Db, key: string) {
  const [story] = await db.select(receipt).from(stories).where(eq(stories.creationKey, key));
  return story;
}

// A failed assertion writes NULL into a NOT NULL column. SQLite aborts the entire
// batch, including subsequent relationship changes, even on a same-second save.
function nextRevision(revision: number, draftsOnly = false) {
  return sql`case when revision = ${revision} ${draftsOnly ? sql`and status = 'draft'` : sql``} then revision + 1 end`;
}

function difference(before: number[], after: number[]) {
  const old = new Set(before);
  const next = new Set(after);
  return {
    add: [...next].filter((id) => !old.has(id)),
    remove: [...old].filter((id) => !next.has(id)),
  };
}

// JSON keeps even a gallery with hundreds of photos under D1's parameter limit.
function syncMedia(db: Db, id: number | SQL, before: number[], after: number[]) {
  const { add, remove } = difference(before, after);
  const queries: Query[] = [];
  if (remove.length)
    queries.push(
      db
        .delete(storyMedia)
        .where(
          and(
            eq(storyMedia.storyId, id),
            sql`${storyMedia.mediaId} in (select value from json_each(${JSON.stringify(remove)}))`,
          ),
        ),
    );
  if (add.length)
    queries.push(
      db.insert(storyMedia).select(sql`select ${id}, value from json_each(${JSON.stringify(add)})`),
    );
  return queries;
}

/** Save content, links, redirects, pin and revision history in one D1 transaction. */
export async function saveStory(
  db: Db,
  existing: ExistingStory | null,
  input: StoryInput,
  editorId: number,
  newSectionSlug: string,
) {
  const id =
    existing?.id ?? sql<number>`(select id from stories where creation_key = ${input.creationKey})`;
  const queries: Query[] = [];
  const files = [...input.mediaIds, ...(input.coverId ? [input.coverId] : [])];
  queries.push(...syncMedia(db, id, existing?.mediaIds ?? [], files));

  const events = difference(existing?.eventIds ?? [], input.eventIds);
  if (events.remove.length)
    queries.push(
      db
        .delete(storyEvents)
        .where(
          and(
            eq(storyEvents.storyId, id),
            sql`${storyEvents.eventId} in (select value from json_each(${JSON.stringify(events.remove)}))`,
          ),
        ),
    );
  if (events.add.length)
    queries.push(
      db
        .insert(storyEvents)
        .select(sql`select ${id}, value from json_each(${JSON.stringify(events.add)})`),
    );

  const tagNames = new Map(input.tags.map((name) => [tagSlug(name), name]));
  tagNames.delete('');
  const oldTags = existing?.tagRows ?? [];
  const removed = oldTags.filter((tag) => !tagNames.has(tag.slug)).map((tag) => tag.id);
  if (removed.length)
    queries.push(
      db.delete(storyTags).where(and(eq(storyTags.storyId, id), inArray(storyTags.tagId, removed))),
    );
  for (const tag of oldTags) tagNames.delete(tag.slug);
  if (tagNames.size) {
    queries.push(
      db
        .insert(tags)
        .values([...tagNames].map(([slug, name]) => ({ slug, name })))
        .onConflictDoNothing(),
      db
        .insert(storyTags)
        .select(
          sql`select ${id}, id from tags where slug in (select value from json_each(${JSON.stringify([...tagNames.keys()])}))`,
        ),
    );
  }

  const was = existing?.credits ?? [];
  const creditKey = (c: { personId: number | null; role: string }) => `${c.personId}:${c.role}`;
  // The form groups roles, but older bylines can interleave them. Preserve their
  // order and sort values unless the editor actually changes the people or order.
  const sameByline = CREDIT_ROLES.every(
    (role) =>
      was
        .filter((c) => c.role === role)
        .map(creditKey)
        .join(',') ===
      input.credits
        .filter((c) => c.role === role)
        .map(creditKey)
        .join(','),
  );
  const oldOrder = new Map(was.map((c) => [creditKey(c), c.sort]));
  const kept = new Set(input.credits.map(creditKey));
  const dropped = was.filter((c) => !kept.has(creditKey(c)));
  if (dropped.length)
    queries.push(
      db
        .delete(storyAuthors)
        .where(
          and(
            eq(storyAuthors.storyId, id),
            sql`(person_id, role) in (select value ->> '$.personId', value ->> '$.role' from json_each(${JSON.stringify(dropped)}))`,
          ),
        ),
    );
  const changed = sameByline
    ? []
    : input.credits
        .map((c, sort) => ({ ...c, sort }))
        .filter((c) => oldOrder.get(creditKey(c)) !== c.sort);
  if (input.newPeople.length) {
    // Drizzle binds defaults too. Keep each insert well within the D1 limit.
    for (let i = 0; i < input.newPeople.length; i += 12) {
      queries.push(db.insert(people).values(input.newPeople.slice(i, i + 12)));
    }
  }
  if (changed.length) {
    queries.push(
      db
        .insert(storyAuthors)
        .select(sql`
      select ${id}, coalesce(value ->> '$.personId', (select id from people where slug = value ->> '$.slug')),
        value ->> '$.role', value ->> '$.sort'
      from json_each(${JSON.stringify(changed)}) where true
    `)
        .onConflictDoUpdate({
          target: [storyAuthors.storyId, storyAuthors.personId, storyAuthors.role],
          set: { sort: sql`excluded.sort` },
        }),
    );
  }

  const snapshot = { title: input.title, dek: input.dek, body: input.body };
  const textChanged =
    !existing ||
    existing.title !== input.title ||
    existing.dek !== input.dek ||
    JSON.stringify(existing.body) !== JSON.stringify(input.body);
  const fields = {
    sectionId: input.sectionId,
    kind: input.kind,
    slug: input.slug,
    coverId: input.coverId,
    cartoonOnTop: input.cartoonOnTop,
    writerPhoto: input.writerPhoto,
    videoUrl: input.videoUrl,
    shareTitle: input.shareTitle,
    shareSummary: input.shareSummary,
  };
  const metadataChanged =
    !existing ||
    (Object.keys(fields) as Array<keyof typeof fields>).some((k) => fields[k] !== existing[k]);
  if (existing && !metadataChanged && !textChanged && !queries.length && input.pinned === null) {
    return { ...existing, createdPeople: [] };
  }

  if (textChanged) {
    if (existing) {
      // Imported stories may have no history. Keep their original text, once.
      queries.push(
        db.insert(storyVersions).select(sql`
        select null, ${id}, ${existing.title}, ${existing.dek}, ${JSON.stringify(existing.body)},
          null, null, 'As it was before editing here', ${Math.floor(existing.updatedAt.getTime() / 1000)}
        where not exists (select 1 from story_versions where story_id = ${id})`),
      );
    }
    // Only the latest version can be extended. Decide from the database inside
    // this batch, distinguishing both the account and the selected staff member.
    const merge = existing && input.intent === 'autosave';
    const sessionId = merge
      ? sql`(select case when saved_by = ${editorId} and person_id is ${input.personId}
      and saved_at > unixepoch() - ${VERSION_MINUTES * 60} then id end
      from story_versions where story_id = ${id} order by saved_at desc, id desc limit 1)`
      : sql`null`;
    // Only the note needs a read outside the batch. The revision guard rejects
    // the whole save if the story changed while this comparison was prepared.
    const [before] = merge
      ? await db
          .select({
            title: storyVersions.title,
            dek: storyVersions.dek,
            body: storyVersions.body,
          })
          .from(storyVersions)
          .where(eq(storyVersions.storyId, existing.id))
          .orderBy(desc(storyVersions.savedAt), desc(storyVersions.id))
          .limit(1)
          .offset(1)
      : [];
    const mergedNote = describeChange(
      before ? { ...before, body: before.body as Doc } : null,
      snapshot,
    );
    queries.push(
      db
        .insert(storyVersions)
        .values({
          id: sessionId,
          storyId: id,
          ...snapshot,
          note: describeChange(existing, snapshot),
          savedBy: editorId,
          personId: input.personId,
        })
        .onConflictDoUpdate({
          target: storyVersions.id,
          set: {
            title: sql`excluded.title`,
            dek: sql`excluded.dek`,
            body: sql`excluded.body`,
            note: mergedNote,
            savedAt: sql`unixepoch()`,
          },
        }),
    );
  }

  const oldPath = existing ? `/${existing.sectionSlug}/${existing.slug}` : null;
  const newPath = `/${newSectionSlug}/${input.slug}`;
  if (existing && isLive(existing, new Date()) && oldPath && oldPath !== newPath) {
    queries.push(
      db.delete(redirects).where(eq(redirects.fromPath, newPath)),
      db
        .insert(redirects)
        .values({ fromPath: oldPath, toPath: newPath })
        .onConflictDoUpdate({ target: redirects.fromPath, set: { toPath: newPath } }),
      db.update(redirects).set({ toPath: newPath }).where(eq(redirects.toPath, oldPath)),
    );
  }

  const key = 'home.pinned_story_id';
  if (input.pinned === true) {
    const value = sql`cast(${id} as text)`;
    queries.push(
      db
        .insert(settings)
        .values({ key, value, updatedBy: editorId })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value, updatedBy: editorId, updatedAt: sql`unixepoch()` },
        }),
    );
  } else if (input.pinned === false) {
    queries.push(
      db
        .update(settings)
        .set({ value: sql`'null'`, updatedBy: editorId, updatedAt: sql`unixepoch()` })
        .where(and(eq(settings.key, key), sql`${settings.value} = cast(${id} as text)`)),
    );
  }

  const row = { ...fields, updatedByPersonId: input.personId, updatedAt: sql`unixepoch()` };
  const save = existing
    ? db
        .update(stories)
        .set({
          ...row,
          ...(textChanged ? snapshot : {}),
          revision: nextRevision(existing.revision, input.intent === 'autosave'),
        })
        .where(eq(stories.id, existing.id))
        .returning(receipt)
    : db
        .insert(stories)
        .values({ ...row, ...snapshot, creationKey: input.creationKey })
        .returning(receipt);

  const names = db
    .select({ id: people.id, name: people.name, slug: people.slug })
    .from(people)
    .where(
      inArray(
        people.slug,
        input.newPeople.map((p) => p.slug),
      ),
    );
  const results = await db.batch([save, ...queries, ...(input.newPeople.length ? [names] : [])]);
  const [saved] = results[0];
  const createdPeople = input.newPeople.length ? (results.at(-1) as Awaited<typeof names>) : [];
  return { ...saved, createdPeople };
}

export async function setStoryState(
  db: Db,
  id: number,
  status: StoryStatus,
  publishedAt: Date | null,
  revision?: number,
  personId?: number | null,
) {
  const [row] = await db
    .update(stories)
    .set({
      status,
      publishedAt,
      revision: sql`revision + 1`,
      updatedAt: sql`unixepoch()`,
      updatedByPersonId: personId,
    })
    .where(
      and(eq(stories.id, id), revision === undefined ? undefined : eq(stories.revision, revision)),
    )
    .returning({ revision: stories.revision });
  return row;
}

/** The saves of a story, newest first, with who saved each and what changed. */
export async function listVersions(db: Db, storyId: number, limit = 30) {
  return db
    .select({
      id: storyVersions.id,
      title: storyVersions.title,
      savedAt: storyVersions.savedAt,
      note: storyVersions.note,
      person: people.name,
    })
    .from(storyVersions)
    .leftJoin(people, eq(people.id, storyVersions.personId))
    .where(eq(storyVersions.storyId, storyId))
    .orderBy(desc(storyVersions.savedAt), desc(storyVersions.id))
    .limit(limit);
}

export async function getVersion(db: Db, storyId: number, versionId: number) {
  const [row] = await db
    .select()
    .from(storyVersions)
    .where(and(eq(storyVersions.id, versionId), eq(storyVersions.storyId, storyId)))
    .limit(1);
  return row ?? null;
}

/** Puts an older version's headline, summary and text back, keeping a snapshot of it. */
export async function restoreVersion(
  db: Db,
  storyId: number,
  version: typeof storyVersions.$inferSelect,
  editorId: number,
  personId: number | null = null,
  note = 'Restored an earlier version',
  expectedRevision?: number,
) {
  const story = await getStoryForEdit(db, storyId);
  if (!story || (expectedRevision !== undefined && story.revision !== expectedRevision))
    return false;
  const ids = await existingMediaIds(db, docMediaIds(version.body as Doc));
  if (story.coverId) ids.push(story.coverId);
  await runBatch(db, [
    db
      .update(stories)
      .set({
        revision: nextRevision(story.revision),
        title: version.title,
        dek: version.dek,
        body: version.body,
        updatedAt: sql`(unixepoch())`,
        updatedByPersonId: personId,
      })
      .where(eq(stories.id, storyId)),
    ...syncMedia(db, storyId, story.mediaIds, ids),
    db.insert(storyVersions).values({
      storyId,
      title: version.title,
      dek: version.dek,
      body: version.body,
      savedBy: editorId,
      personId,
      note,
    }),
  ]);
  return true;
}

/** Marks someone as having this story open, and says who else has it open right now. */
export async function touchPresence(db: Db, storyId: number, personId: number) {
  await db
    .insert(storyPresence)
    .values({ storyId, personId })
    .onConflictDoUpdate({
      target: [storyPresence.storyId, storyPresence.personId],
      set: { seenAt: sql`(unixepoch())` },
    });
  return db
    .select({ id: editors.id, name: editors.name })
    .from(storyPresence)
    .innerJoin(editors, eq(editors.id, storyPresence.personId))
    .where(
      and(
        eq(storyPresence.storyId, storyId),
        sql`${storyPresence.personId} <> ${personId}`,
        sql`${storyPresence.seenAt} > unixepoch() - 90`,
      ),
    );
}

export async function leavePresence(db: Db, storyId: number, personId: number) {
  await db
    .delete(storyPresence)
    .where(and(eq(storyPresence.storyId, storyId), eq(storyPresence.personId, personId)));
}
