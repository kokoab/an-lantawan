import type { APIRoute } from 'astro';
import { optionalText } from '../../../core/forms';
import { acceptsFileForm } from '../../../core/media';
import { parsePage } from '../../../core/paging';
import { db } from '../../../db/client';
import { listMedia } from '../../../db/queries/admin/media';
import { editorOf, record } from '../../../lib/admin';
import { storeUpload } from '../../../lib/uploads';

/** Photos for the story editor's picker. Signed-in editors only (see the middleware). */
export const GET: APIRoute = async ({ url }) => {
  const kind = url.searchParams.get('kind') === 'pdf' ? 'pdf' : 'image';
  const page = parsePage(url.searchParams.get('page')) ?? 1;
  const q = (url.searchParams.get('q') ?? '').slice(0, 100);
  const { rows, pages } = await listMedia(db, { kind, q, page, perPage: 24 });
  return Response.json({
    ok: true,
    pages,
    items: rows.map((m) => ({
      id: m.id,
      key: m.key,
      alt: m.alt ?? '',
      caption: m.caption ?? '',
      creditPersonId: m.creditPersonId,
      creditText: m.creditText,
      focalX: m.focalX,
      focalY: m.focalY,
      width: m.width,
      height: m.height,
    })),
  });
};

/** Uploads one photo from the story editor, or a print issue's PDF while its form is filled in. */
export const POST: APIRoute = async (context) => {
  const editor = editorOf(context);
  if (!acceptsFileForm(context.request))
    return Response.json(
      {
        ok: false,
        error: 'Use the Print issues uploader for large PDFs. Keep photos under 10 MB.',
      },
      { status: 413 },
    );
  const form = await context.request.formData().catch(() => null);
  const file = form?.get('file');
  const want = form?.get('kind') === 'pdf' ? 'pdf' : 'image';
  if (!(file instanceof File)) {
    const error = want === 'pdf' ? 'Choose the PDF to upload.' : 'Choose a photo to upload.';
    return Response.json({ ok: false, error }, { status: 400 });
  }
  const alt = optionalText(300).safeParse(String(form?.get('alt') ?? ''));
  const stored = await storeUpload(db, file, editor.id, {
    want,
    alt: alt.success ? alt.data : null,
  });
  if (!stored.ok) return Response.json({ ok: false, error: stored.error }, { status: 422 });
  await record(editor, {
    action: 'upload',
    entityType: 'media',
    entityId: stored.media.id,
    summary: `Uploaded ${stored.media.key.split('/').pop()}`,
  });
  const m = stored.media;
  return Response.json({
    ok: true,
    item: {
      id: m.id,
      key: m.key,
      alt: m.alt ?? '',
      caption: m.caption ?? '',
      width: m.width,
      height: m.height,
      bytes: m.bytes,
      pages: stored.pages,
    },
  });
};
