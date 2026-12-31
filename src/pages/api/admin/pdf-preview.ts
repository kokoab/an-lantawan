import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { imageSize } from 'image-size';
import {
  MAX_INDEX_BYTES,
  MAX_ZOOM_BYTES,
  PAGE_EDGE,
  pageBoxes,
  pageImageKey,
  pageIndexKey,
  pageZoomKey,
  zoomPack,
  zoomSize,
} from '../../../core/page-images';
import {
  TURN_COLUMNS,
  TURN_HEIGHT,
  TURN_LIMIT,
  turnSheetKey,
  turnSheetSize,
} from '../../../core/turn-sheet';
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

/** Accept only a fitted bitmap. Browsers without a WebP encoder send JPEG instead. */
async function fittedPage(bytes: Uint8Array<ArrayBuffer>) {
  let info: ReturnType<typeof imageSize>;
  try {
    info = imageSize(bytes);
  } catch {
    return;
  }
  if (Math.abs(Math.max(info.width, info.height) - PAGE_EDGE) > 1) return;
  if (info.type === 'webp' && new DataView(bytes.buffer).getUint32(4, true) + 8 === bytes.length)
    return bytes;
  if (info.type !== 'jpg' || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return;
  const result = await env.IMAGES.input(new Blob([bytes]).stream()).output({
    format: 'image/webp',
    quality: 90,
  });
  return new Uint8Array(await result.response().arrayBuffer());
}

/** Never activate an incomplete upload. One bounded R2 listing covers the whole issue. */
async function completeIndex(key: string, bytes: Uint8Array) {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return;
  }
  const boxes = Array.isArray(value) && pageBoxes(value, value.length);
  if (!boxes) return;
  const { objects } = await env.MEDIA.list({
    prefix: `${key}.p`,
    limit: 3 * TURN_LIMIT + 1,
    include: ['customMetadata'],
  });
  const files = new Map(objects.map((object) => [object.key, object]));
  for (const [i, box] of boxes.entries()) {
    const image = files.get(pageImageKey(key, i + 1));
    if (!image?.size || image.size > MAX_SHEET_BYTES) return;
    for (const hd of [false, true]) {
      const tiles = hd ? box.hdTiles : box.tiles;
      if (!tiles) continue;
      const pack = files.get(pageZoomKey(key, i + 1, hd));
      if (pack?.size !== tiles.reduce((sum, size) => sum + size, 0)) return;
      // Matching totals alone would allow wrong byte offsets or a transposed grid.
      if (pack.customMetadata?.grid !== JSON.stringify({ ...zoomSize(box, hd), tiles })) return;
    }
  }
  return new TextEncoder().encode(JSON.stringify(boxes));
}

/** Store each derived file once, always under the library PDF's own key. */
export const POST: APIRoute = async (context) => {
  const editor = editorOf(context);
  const { request, url } = context;
  const length = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(length) || length < 1) return refuse('Send the previews.', 411);
  const index = url.searchParams.has('index');
  const page = url.searchParams.get('page');
  const zoom = url.searchParams.get('zoom');
  if (Number(index) + Number(page !== null) + Number(zoom !== null) > 1)
    return refuse('Invalid page.', 422);
  if (length > (index ? MAX_INDEX_BYTES : zoom !== null ? MAX_ZOOM_BYTES : MAX_SHEET_BYTES))
    return refuse('Those previews are too big.', 413);

  const id = idParam(url.searchParams.get('id'));
  const pdf = id === null ? null : await getMedia(db, id);
  if (pdf?.kind !== 'pdf') return refuse('That PDF isn’t in the library.', 404);

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length !== length) return refuse('Incomplete preview.', 422);
  let key = turnSheetKey(pdf.key);
  let contentType = 'image/jpeg';
  let body: Uint8Array<ArrayBuffer> | undefined;
  const customMetadata: Record<string, string> = { uploadedBy: String(editor.id) };
  if (index) {
    key = pageIndexKey(pdf.key);
    contentType = 'application/json';
    body = await completeIndex(pdf.key, bytes);
  } else if (page !== null) {
    const n = idParam(page);
    if (!n || n > TURN_LIMIT) return refuse('Invalid page.', 422);
    key = pageImageKey(pdf.key, n);
    contentType = 'image/webp';
    body = await fittedPage(bytes);
  } else if (zoom !== null) {
    const n = idParam(zoom);
    if (!n || n > TURN_LIMIT) return refuse('Invalid page.', 422);
    contentType = 'application/octet-stream';
    if (request.headers.get('Content-Type') !== contentType)
      return refuse('Invalid tile format.', 415);
    const hd = url.searchParams.has('hd');
    const grid = zoomPack(bytes, hd);
    if (grid) {
      key = pageZoomKey(pdf.key, n, hd);
      customMetadata.grid = JSON.stringify(grid);
      body = bytes;
    }
  } else if (isTurnSheet(bytes)) {
    body = bytes;
  }
  if (!body) return refuse('Those previews couldn’t be read.', 422);
  const stored = await env.MEDIA.put(key, body, {
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    httpMetadata: { contentType },
    customMetadata,
  });
  if (!stored) return refuse('That PDF already has previews.', 409);
  // The PDF may have been deleted while this was being written; its clean-up has already run.
  if (!(await getMedia(db, pdf.id))) {
    await env.MEDIA.delete(key);
    return refuse('That PDF isn’t in the library.', 404);
  }
  return Response.json({ ok: true });
};
