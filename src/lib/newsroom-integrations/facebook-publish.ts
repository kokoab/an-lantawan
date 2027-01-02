import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MAX_BYTES, sniff } from '../../core/media';
import { NewsroomError, requirePermission } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import { currentTicket, mutateNewsroom } from '../../db/queries/admin/newsroom';
import { liveWebsitePath } from '../../db/queries/admin/newsroom-read';
import type { SignedInEditor } from '../../db/queries/auth';
import {
  newsroomProjects as projects,
  facebookPublications as receipts,
  newsroomTickets as tickets,
} from '../../db/schema';
import { approvedImages } from './drive';
import { digest } from './files';
import { connectDrive, invalidDrive } from './google';
import { external, id, readService, secret } from './http';

export const facebookConfig = z.object({
  FACEBOOK_PAGE_ID: z.string().regex(/^[1-9]\d{0,29}$/),
  FACEBOOK_PAGE_ACCESS_TOKEN: secret,
  FACEBOOK_GRAPH_VERSION: z
    .string()
    .regex(/^v\d{1,3}\.\d{1,2}$/)
    .default('v27.0'),
});
export const facebookPublication = z.strictObject({
  id,
  revision: id,
  caption: z.string().trim().min(1).max(10000),
  fileIds: z
    .array(id)
    .max(10)
    .refine((ids) => new Set(ids).size === ids.length),
  confirmed: z.literal(true),
  includeWebsite: z.boolean(),
});
type Input = z.output<typeof facebookPublication>;
type Ticket = Awaited<ReturnType<typeof currentTicket>>;
type Page = { base: string; headers: { Authorization: string }; id: string };
const stale = () => new NewsroomError('Refresh the ticket and check its publication status.', 409);
const uncertain = () =>
  new NewsroomError(
    'A Facebook post may already be live. Check the Page and link the existing post to this ticket.',
    409,
  );

// https://developers.facebook.com/docs/graph-api/reference/page/photos/
// Keep Drive URLs private and stage only temporary, unpublished uploads.
async function preparePost(db: Db, page: Page, ticket: Ticket, input: Input) {
  const body = new URLSearchParams({ message: input.caption });
  if (!input.fileIds.length) return body;
  const files = await approvedImages(db, ticket, input.fileIds);
  const drive = await connectDrive(db);
  const parent = await drive.folder(ticket);
  const problem = 'Facebook couldn’t upload a selected photo. Check the file and Page connection.';
  for (const [index, file] of files.entries()) {
    const { bytes, mime } = await drive.download(parent, file.url, file.hash, MAX_BYTES.image);
    const type = sniff(bytes);
    if (type?.kind !== 'image' || type.mime !== mime) throw invalidDrive();
    if (!['jpg', 'png', 'gif'].includes(type.ext))
      throw new NewsroomError('Choose a JPG, PNG or GIF photo for Facebook.');
    const form = new FormData();
    form.set('published', 'false');
    form.set('temporary', 'true');
    form.set('source', new Blob([bytes], { type: mime }), `photo.${type.ext}`);
    const response = await external(`${page.base}/photos`, problem, {
      method: 'POST',
      headers: page.headers,
      body: form,
    });
    const photo = await readService(
      response,
      z.object({ id: z.string().regex(/^[1-9]\d{0,29}$/) }),
      problem,
    );
    body.set(`attached_media[${index}]`, JSON.stringify({ media_fbid: photo.id }));
  }
  return body;
}

// https://developers.facebook.com/docs/pages-api/posts/
async function send(page: Page, body: URLSearchParams, release: () => Promise<void>) {
  const response = await fetch(`${page.base}/feed`, {
    method: 'POST',
    headers: page.headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  }).catch(() => null);
  if (!response) throw uncertain();
  const result = await response.json().catch(() => null);
  // Only an explicit Graph rejection is safe to retry. A timeout, server error
  // or unexpected success payload can mean Facebook already accepted the post.
  if (
    [400, 401, 403].includes(response.status) &&
    z.object({ error: z.object({ code: z.number().int() }) }).safeParse(result).success
  ) {
    await release();
    throw new NewsroomError(
      'Facebook rejected the post. Check the Page permissions and content.',
      502,
    );
  }
  const post = z
    .object({ id: z.string().regex(/^[1-9]\d{0,29}_[1-9]\d{0,29}$/) })
    .safeParse(result);
  if (!response.ok || !post.success || !post.data.id.startsWith(`${page.id}_`)) throw uncertain();
  return `https://www.facebook.com/${page.id}/posts/${post.data.id.split('_')[1]}`;
}

export async function publishFacebook(
  db: Db,
  editor: SignedInEditor,
  input: Input,
  config: z.output<typeof facebookConfig>,
) {
  requirePermission(editor.permissions, 'publish');
  const page = {
    id: config.FACEBOOK_PAGE_ID,
    base: `https://graph.facebook.com/${config.FACEBOOK_GRAPH_VERSION}/${config.FACEBOOK_PAGE_ID}`,
    headers: { Authorization: `Bearer ${config.FACEBOOK_PAGE_ACCESS_TOKEN}` },
  };
  const ticket = await currentTicket(db, input.id);
  const requestHash = await digest(new TextEncoder().encode(JSON.stringify([page.id, input])));
  const match = eq(receipts.ticketId, input.id);
  const [existing] = await db.select().from(receipts).where(match).limit(1);
  if (existing && !existing.url) throw uncertain();
  if (existing?.url && existing.requestHash !== requestHash)
    throw new NewsroomError(
      `This ticket already has a Facebook post. Check the link before updating the ticket. ${existing.url}`,
      409,
    );
  if (existing?.url && ticket.stage === 'published' && ticket.facebookUrls.includes(existing.url))
    return existing.url;
  if (
    ticket.stage !== 'ready' ||
    ticket.backlog ||
    ticket.revision !== input.revision ||
    (input.includeWebsite && !ticket.websiteUrl)
  )
    throw stale();

  let url = existing?.url;
  const startedAt = existing?.startedAt ?? new Date().toISOString();
  if (!url) {
    // Claim before any uploads. The primary key serializes competing editors.
    const [claim] = await db
      .insert(receipts)
      .values({
        ticketId: ticket.id,
        editorId: editor.id,
        requestHash,
        startedAt,
      })
      .onConflictDoNothing()
      .returning();
    if (!claim) throw uncertain();
    const release = async () => {
      await db.delete(receipts).where(and(match, eq(receipts.requestHash, requestHash)));
    };
    let body: URLSearchParams;
    try {
      body = await preparePost(db, page, ticket, input);
      // Recheck under one database snapshot just before the public request.
      const website = input.includeWebsite
        ? sql`${liveWebsitePath} = ${ticket.websiteUrl}`
        : sql`1`;
      const [ready] = await db
        .select({ id: tickets.id })
        .from(tickets)
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .where(
          and(
            eq(tickets.id, ticket.id),
            eq(tickets.revision, input.revision),
            eq(tickets.stage, 'ready'),
            eq(tickets.backlog, false),
            eq(projects.archived, false),
            website,
          ),
        )
        .limit(1);
      if (!ready) throw stale();
    } catch (error) {
      await release();
      throw error;
    }
    url = await send(page, body, release);
  }
  try {
    // Save a recoverable receipt first. A retry after a failed local transaction
    // can then finish the ticket without ever sending another Page request.
    if (!existing) await db.update(receipts).set({ url }).where(match);
    await mutateNewsroom(db, editor, {
      action: 'publishTicket',
      id: ticket.id,
      revision: input.revision,
      facebookUrls: [url],
      facebookCaption: input.caption,
      channels: input.includeWebsite ? ['website', 'facebook'] : ['facebook'],
      publishedAt: startedAt,
    });
  } catch {
    throw new NewsroomError(
      `Facebook published the post. Refresh the ticket and link it manually if needed. ${url}`,
      409,
    );
  }
  return url;
}
