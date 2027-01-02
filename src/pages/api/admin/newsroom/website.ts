import { z } from 'zod';
import { NewsroomError, requirePermission } from '../../../../core/newsroom-rules';
import { db } from '../../../../db/client';
import { listAdminStories } from '../../../../db/queries/admin/stories';
import { checkLength, endpoint } from '../../../../lib/newsroom-integrations/http';
import { publication, publishWebsite } from '../../../../lib/newsroom-integrations/website';

export const GET = endpoint(async ({ url }, editor) => {
  requirePermission(editor.permissions, 'stories');
  requirePermission(editor.permissions, 'publish');
  const search = z
    .strictObject({ q: z.string().trim().max(250).default('') })
    .safeParse(Object.fromEntries(url.searchParams));
  if (!search.success) throw new NewsroomError('Use up to 250 characters for the headline.');
  const { rows } = await listAdminStories(db, {
    status: 'draft',
    sectionId: null,
    kind: null,
    q: search.data.q,
    page: 1,
    perPage: 25,
  });
  return Response.json({ ok: true, stories: rows.map(({ id, title }) => ({ id, title })) });
});
export const POST = endpoint(async ({ request }, editor) => {
  checkLength(request, 64 * 1024);
  const input = publication.safeParse(await request.json().catch(() => null));
  if (!input.success)
    throw new NewsroomError(
      'Check the linked story and add a description to each selected photo. Choose up to 10 photos.',
    );
  return Response.json({ ok: true, url: await publishWebsite(db, editor, input.data) });
});
