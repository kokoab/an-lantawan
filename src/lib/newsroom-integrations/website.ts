import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Doc, Image } from '../../core/content/doc';
import { cleanDoc } from '../../core/content/validate';
import { MAX_BYTES, sniff } from '../../core/media';
import { NewsroomError, requirePermission } from '../../core/newsroom-rules';
import { isLive, nextState } from '../../core/stories';
import { canPublish } from '../../core/stories-checks';
import { type Query, runBatch } from '../../db/batch';
import type { Db } from '../../db/client';
import { activityInsert } from '../../db/queries/activity';
import { currentTicket, setWebsiteStory } from '../../db/queries/admin/newsroom';
import { type ExistingStory, getStoryForEdit } from '../../db/queries/admin/stories';
import type { SignedInEditor } from '../../db/queries/auth';
import {
  newsroomActivity,
  stories,
  storyMedia,
  storyVersions,
  newsroomTickets as tickets,
} from '../../db/schema';
import { record } from '../admin';
import { checksFor } from '../story-save';
import { storeUpload } from '../uploads';
import { approvedImages } from './drive';
import { connectDrive, invalidDrive } from './google';
import { id } from './http';

const details = z.strictObject({
  fileId: id,
  alt: z.string().trim().min(1).max(300),
  caption: z.string().trim().max(500),
});
export const publication = z
  .strictObject({
    id,
    storyId: id,
    fileIds: z.array(id).max(10),
    imageDetails: z.array(details).max(10).default([]),
  })
  .refine(
    ({ fileIds, imageDetails }) =>
      new Set(fileIds).size === fileIds.length &&
      imageDetails.length === fileIds.length &&
      fileIds.every((fileId, i) => imageDetails[i].fileId === fileId),
  );
type Input = z.output<typeof publication>;
type Ticket = Awaited<ReturnType<typeof currentTicket>>;
const conflict = () =>
  new NewsroomError('The ticket or story changed. Refresh and check both before publishing.', 409);

async function importImages(db: Db, editor: SignedInEditor, ticket: Ticket, input: Input) {
  const images: Image[] = [];
  if (!input.fileIds.length) return images;
  const selected = await approvedImages(db, ticket, input.fileIds);
  const drive = await connectDrive(db);
  const parent = await drive.folder(ticket);
  // Buffer one approved image at a time, including the existing uploader's variants.
  for (const [index, file] of selected.entries()) {
    const { alt, caption } = input.imageDetails[index];
    const { bytes, mime } = await drive.download(parent, file.url, file.hash, MAX_BYTES.image);
    if (sniff(bytes)?.mime !== mime) throw invalidDrive();
    const saved = await storeUpload(db, new File([bytes], file.name, { type: mime }), editor.id, {
      want: 'image',
      alt,
      caption,
      newsroomFileId: file.id,
    });
    if (!saved.ok) throw new NewsroomError(saved.error);
    if (saved.created)
      await record(editor, {
        action: 'upload',
        entityType: 'media',
        entityId: saved.media.id,
        summary: 'Imported an approved ticket image.',
      });
    images.push({
      type: 'image',
      attrs: { mediaId: saved.media.id, key: saved.media.key, alt, caption },
    });
  }
  return images;
}

async function checkStory(db: Db, story: ExistingStory) {
  const checks = await checksFor(db, story);
  if (!canPublish(checks))
    throw new NewsroomError(
      checks.find((check) => check.level === 'problem')?.text ??
        'Check the story before publishing.',
    );
}

// A website publication and its ticket receipt must commit together. The standalone
// story editor's publishStory changes the story before the ticket can be checked.
// Match its checksFor, nextState, byline attribution, revision and undo behavior.
async function publishBatch(
  db: Db,
  editor: SignedInEditor,
  ticket: Ticket,
  story: ExistingStory,
  images: Image[],
  url: string,
) {
  const now = new Date();
  const next = nextState(story, 'publish', story.publishedAt ?? now, now);
  if (next.status !== 'published')
    throw new NewsroomError('Check the publication date in the story editor first.');
  const personId = editor.person?.id ?? null;
  const content: Doc = { type: 'doc', content: [...story.body.content, ...images] };
  if (images.length && cleanDoc(content)?.content.length !== content.content.length)
    throw new NewsroomError('Check the story length and image placement in the story editor.');
  const writes: Query[] = [
    db
      .update(tickets)
      .set({
        websiteUrl: url,
        updatedAt: now.toISOString(),
        revision: sql`case when revision=${ticket.revision} and stage='ready' and story_id=${story.id} and backlog=0
      and exists (select 1 from newsroom_projects where id=${ticket.projectId} and archived=0) then revision+1 end`,
      })
      .where(eq(tickets.id, ticket.id)),
    db
      .update(stories)
      .set({
        ...next,
        updatedByPersonId: personId,
        updatedAt: now,
        ...(images.length ? { body: content } : {}),
        revision: sql`case when revision=${story.revision} and status='draft'
      and exists (select 1 from sections where id=${story.sectionId} and slug=${story.sectionSlug})
      and (cover_id is null or exists(select 1 from media where id=cover_id and length(trim(alt))>0))
      then revision+1 end`,
      })
      .where(eq(stories.id, story.id)),
    db.insert(newsroomActivity).values({
      personId: editor.id,
      ticketId: ticket.id,
      at: now.toISOString(),
      kind: 'website',
      text: 'published the linked story on the website.',
    }),
    activityInsert(db, {
      editorId: editor.id,
      personId,
      area: 'Stories',
      action: 'publish',
      entityType: 'story',
      entityId: story.id,
      summary: `Published “${story.title}”`,
      undo: {
        kind: 'story-state',
        storyId: story.id,
        status: story.status,
        publishedAt: story.publishedAt?.toISOString() ?? null,
      },
    }),
  ];
  if (images.length) {
    writes.push(
      db
        .insert(storyMedia)
        .values(images.map(({ attrs }) => ({ storyId: story.id, mediaId: Number(attrs.mediaId) })))
        .onConflictDoNothing(),
      db.insert(storyVersions).select(sql`
        select null, ${story.id}, ${story.title}, ${story.dek}, ${JSON.stringify(story.body)}, null, null,
        'Before importing approved images', ${Math.floor(story.updatedAt.getTime() / 1000)}
        where not exists(select 1 from story_versions where story_id=${story.id})`),
      db.insert(storyVersions).values({
        storyId: story.id,
        title: story.title,
        dek: story.dek,
        body: content,
        savedBy: editor.id,
        personId,
        note: 'Added approved ticket images',
      }),
    );
  }
  try {
    await runBatch(db, writes);
  } catch (error) {
    if (error instanceof Error && /constraint/i.test(String(error.cause ?? error.message)))
      throw conflict();
    throw error;
  }
}

export async function publishWebsite(db: Db, editor: SignedInEditor, input: Input) {
  requirePermission(editor.permissions, 'publish');
  requirePermission(editor.permissions, 'stories');
  if (input.fileIds.length) requirePermission(editor.permissions, 'media');
  const ticket = await currentTicket(db, input.id);
  if (ticket.stage !== 'ready' || ticket.backlog || ticket.storyId !== input.storyId)
    throw conflict();
  const story = await getStoryForEdit(db, input.storyId);
  if (!story?.sectionSlug || !story.slug) throw conflict();
  const url = `/${story.sectionSlug}/${story.slug}`;
  if (!/^\/[\w-]+\/[\w-]+$/.test(url)) throw conflict();
  if (isLive(story, new Date())) {
    if (input.fileIds.length) {
      const selected = await approvedImages(db, ticket, input.fileIds);
      if (
        ticket.websiteUrl !== url ||
        !selected.every((file, index) =>
          story.body.content.some(
            (block) =>
              block.type === 'image' &&
              block.attrs.key?.startsWith(`uploads/newsroom/${file.id}-${file.hash}.`) &&
              block.attrs.alt === input.imageDetails[index].alt &&
              block.attrs.caption === input.imageDetails[index].caption,
          ),
        )
      )
        throw new NewsroomError(
          'This story is live. Use the story editor to change its images.',
          409,
        );
    }
    await setWebsiteStory(db, editor, ticket.id, story.id, url);
    return url;
  }
  if (
    story.status !== 'draft' ||
    ticket.websiteUrl ||
    (story.publishedAt && story.publishedAt > new Date())
  )
    throw new NewsroomError('Check the story’s status and date in the story editor first.', 409);
  await checkStory(db, story);
  const images = await importImages(db, editor, ticket, input);
  if (images.length)
    await checkStory(db, {
      ...story,
      body: { type: 'doc', content: [...story.body.content, ...images] },
    });
  await publishBatch(db, editor, ticket, story, images, url);
  return url;
}
