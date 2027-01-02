import type { APIRoute } from 'astro';
import { NewsroomError, newsroomAction } from '../../../core/newsroom-rules';
import { db } from '../../../db/client';
import { mutateNewsroom, newsroomSnapshot } from '../../../db/queries/admin/newsroom';
import { editorOf } from '../../../lib/admin';

function failure(error: unknown) {
  if (error instanceof NewsroomError)
    return Response.json({ ok: false, message: error.message }, { status: error.status });
  const details = error instanceof Error ? String(error.cause ?? error.message) : '';
  if (/unique constraint|not null constraint|Keep one active super admin/i.test(details)) {
    return Response.json(
      {
        ok: false,
        message: 'This entry already exists or changed. Refresh and check before trying again.',
      },
      { status: 409 },
    );
  }
  return Response.json(
    { ok: false, message: 'The workspace couldn’t complete this request. Try again.' },
    { status: 500 },
  );
}
export const GET: APIRoute = async (context) => {
  try {
    return Response.json({ ok: true, data: await newsroomSnapshot(db, editorOf(context)) });
  } catch (error) {
    return failure(error);
  }
};
export const POST: APIRoute = async (context) => {
  try {
    const length = Number(context.request.headers.get('Content-Length'));
    if (!Number.isSafeInteger(length) || length <= 0 || length > 512 * 1024)
      throw new NewsroomError('Send a request under 512 KB.', 413);
    const raw = await context.request.json().catch(() => null);
    const parsed = parseNewsroomAction(raw);
    return Response.json({ ok: true, ...(await mutateNewsroom(db, editorOf(context), parsed)) });
  } catch (error) {
    return failure(error);
  }
};
function parseNewsroomAction(raw: unknown) {
  const result = newsroomAction.safeParse(raw);
  if (result.success) return result.data;
  const field = String(result.error.issues[0]?.path[0] ?? '');
  if (field === 'rows')
    throw new NewsroomError(
      'Check the selected rows. Use a title for each, and select up to 50 rows.',
    );
  if (field === 'fields')
    throw new NewsroomError(
      'Check the project fields. Keep Title and Status and use unique field options.',
    );
  if (field === 'document')
    throw new NewsroomError('Check the plan rows and keep the document under 384 KB.');
  if (field === 'url' || field === 'facebookUrls')
    throw new NewsroomError('Check the link and use a secure HTTPS address.');
  throw new NewsroomError('Check the required fields and try again.');
}
