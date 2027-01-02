import { env } from 'cloudflare:workers';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { NewsroomError } from '../../../../core/newsroom-rules';
import { db } from '../../../../db/client';
import { attachNewsroomFile, currentTicket } from '../../../../db/queries/admin/newsroom';
import { visibleAttachment } from '../../../../db/queries/admin/newsroom-read';
import { newsroomFiles as files } from '../../../../db/schema';
import { canAccessDrive, canEditTicketFiles } from '../../../../lib/newsroom-integrations/access';
import { storeDriveItem } from '../../../../lib/newsroom-integrations/drive';
import { workingFile } from '../../../../lib/newsroom-integrations/files';
import { configured } from '../../../../lib/newsroom-integrations/google';
import { checkLength, endpoint, queryId } from '../../../../lib/newsroom-integrations/http';

const limit = 10 * 1024 * 1024;
const formSchema = z.strictObject({
  id: queryId,
  purpose: z.enum(['ticket', 'comment']),
  file: z.instanceof(File),
});
const query = z.strictObject({ id: queryId, preview: z.string().regex(/^[a-f0-9]{64}$/) });
const invalid = () => new NewsroomError('Select a JPEG, PNG, GIF or WebP image up to 10 MB.');
const denied = () => new NewsroomError('You don’t have access to the images on this ticket.', 403);
const path = (id: number, hash: string) =>
  '/api/admin/newsroom/images?id=' + id + '&preview=' + hash;
const key = (id: number, hash: string) => 'newsroom/images/' + id + '/' + hash;

export const POST = endpoint(async ({ request }, editor) => {
  checkLength(request, limit + 16384);
  const form = await request.formData().catch(() => null);
  const data = formSchema.safeParse(form && Object.fromEntries(form));
  if (!data.success || !form || [...form.keys()].length !== 3 || data.data.file.size > limit)
    throw invalid();
  const { id, purpose, file } = data.data;
  const ticket = await currentTicket(db, id);
  if (!canEditTicketFiles(ticket, editor.id, editor.permissions)) throw denied();
  const upload = await workingFile(file);
  if (upload.kind !== 'drive-image') throw invalid();
  let url: string;
  if (await configured(db)) {
    url = await storeDriveItem(db, editor, ticket, 'upload', upload, purpose);
  } else {
    // Only the isolated local preview opts into storage outside the publication Drive.
    if ((env as unknown as { NEWSROOM_LOCAL_IMAGES?: string }).NEWSROOM_LOCAL_IMAGES !== '1')
      throw new NewsroomError('Connect the publication Drive to upload images.', 503);
    url = path(id, upload.hash);
    await env.MEDIA.put(key(id, upload.hash), upload.bytes, {
      httpMetadata: { contentType: upload.mime },
    });
    await attachNewsroomFile(
      db,
      editor,
      id,
      { name: upload.name, kind: 'private-image', url, previewUrl: url },
      purpose,
    );
  }
  const [saved] = await db
    .select()
    .from(files)
    .where(and(eq(files.ticketId, id), eq(files.url, url)))
    .limit(1);
  if (!saved) throw new NewsroomError('The image could not be attached. Try again.', 409);
  return Response.json({ ok: true, file: saved });
});

export const GET = endpoint(async ({ url }, editor) => {
  const input = query.safeParse(Object.fromEntries(url.searchParams));
  if (!input.success) throw denied();
  const { id, preview } = input.data;
  const ticket = await currentTicket(db, id);
  if (!canAccessDrive(ticket, editor.id, editor.permissions)) throw denied();
  const [row] = await db
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        eq(files.ticketId, id),
        visibleAttachment,
        inArray(files.kind, ['private-image', 'private-comment-image']),
        eq(files.previewUrl, path(id, preview)),
      ),
    )
    .limit(1);
  if (!row) throw denied();
  const image = await env.MEDIA.get(key(id, preview));
  if (!image) throw new NewsroomError('Image unavailable.', 404);
  return new Response(image.body, {
    headers: {
      'Content-Type': image.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
});
