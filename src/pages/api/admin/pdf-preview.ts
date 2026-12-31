import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { imageSize } from 'image-size';
import { TURN_COLUMNS, TURN_HEIGHT, turnSheetKey, turnSheetSize } from '../../../core/turn-sheet';
import { db } from '../../../db/client';
import { getMedia } from '../../../db/queries/admin/media';
import { editorOf, idParam } from '../../../lib/admin';

const MAX_SHEET_BYTES = 8 * 1024 * 1024;

const refuse = (error: string, status: number) => Response.json({ ok: false, error }, { status });

/** A complete JPEG whose pixels are exactly a page-turn grid. */
function isTurnSheet(bytes: Uint8Array) {
  if (bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return false;
  try {
    const { type, width, height } = imageSize(bytes);
    const grid = turnSheetSize((height / TURN_HEIGHT) * TURN_COLUMNS);
    return type === 'jpg' && grid?.width === width && grid.height === height;
  } catch {
    return false;
  }
}

/** Keeps the page-turn previews of an uploaded PDF beside it. Written once, never replaced. */
export const POST: APIRoute = async (context) => {
  const editor = editorOf(context);
  const { request, url } = context;
  const length = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(length) || length < 1) return refuse('Send the previews.', 411);
  if (length > MAX_SHEET_BYTES) return refuse('Those previews are too big.', 413);

  const id = idParam(url.searchParams.get('id'));
  const pdf = id === null ? null : await getMedia(db, id);
  if (pdf?.kind !== 'pdf') return refuse('That PDF isn’t in the library.', 404);

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length !== length || !isTurnSheet(bytes))
    return refuse('Those previews couldn’t be read.', 422);

  const key = turnSheetKey(pdf.key);
  const stored = await env.MEDIA.put(key, bytes, {
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    httpMetadata: { contentType: 'image/jpeg' },
    customMetadata: { uploadedBy: String(editor.id) },
  });
  if (!stored) return refuse('That PDF already has previews.', 409);
  // The PDF may have been deleted while this was being written; its clean-up has already run.
  if (!(await getMedia(db, pdf.id))) {
    await env.MEDIA.delete(key);
    return refuse('That PDF isn’t in the library.', 404);
  }
  return Response.json({ ok: true });
};
