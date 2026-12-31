import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { isPhotoWidth, variantKey } from '../../core/media';
import { isPageAsset } from '../../core/page-images';
import { byteRange } from '../../core/reader';
import { isTurnSheetKey } from '../../core/turn-sheet';

const YEAR = 60 * 60 * 24 * 365;
const DAY = 60 * 60 * 24;

/** Types by extension, for files stored before R2 kept their type. */
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

const missing = () => new Response('Not found', { status: 404 });

/** Keep partial responses out of the edge cache, and never tee a large stream to cache.put. */
export const GET: APIRoute = async ({ params, request, url, locals }) => {
  const key = params.key ?? '';
  if (!/^(uploads|wp)\//.test(key) || key.includes('..')) return missing();
  const { headers: incoming, method } = request;
  const range = incoming.get('Range');
  const condition = incoming.get('If-None-Match');
  // A PDF's page previews are always checked against R2: kept copies would outlive the PDF.
  const isPreview = isTurnSheetKey(key) || isPageAsset(key);
  const cacheable =
    method === 'GET' && !range && !condition && !isPreview && !/\.(pdf|mp3|wav)$/i.test(key);
  const cache = (caches as unknown as { default: Cache }).default;
  if (cacheable) {
    const cached = await cache.match(request);
    if (cached) return cached;
  }

  const w = Number(url.searchParams.get('w'));
  const copy = isPhotoWidth(w) ? variantKey(key, w) : null;
  const read = async (key: string) => {
    if (method === 'HEAD') return env.MEDIA.head(key);
    try {
      return await env.MEDIA.get(key, {
        range: range ? incoming : undefined,
        onlyIf: condition ? new Headers({ 'If-None-Match': condition }) : {},
      });
    } catch (error) {
      // Only rejected ranges need an extra metadata read to supply bytes */size.
      if (
        !range ||
        !(error instanceof Error) ||
        !/range.*not satisfiable|10039/i.test(error.message)
      )
        throw error;
      return env.MEDIA.head(key);
    }
  };
  const variant = copy ? await read(copy) : null;
  const object = variant ?? (await read(key));
  if (!object) return missing();

  const ext = (variant ? 'webp' : (key.split('.').pop() ?? '')).toLowerCase();
  const maxAge = copy && !variant ? `public, max-age=${DAY}` : `public, max-age=${YEAR}, immutable`;
  const headers = new Headers({
    'Content-Type': object.httpMetadata?.contentType ?? TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': isPreview ? 'private, no-cache' : maxAge,
    'Accept-Ranges': 'bytes',
    ETag: object.httpEtag,
    'X-Content-Type-Options': 'nosniff',
  });
  const body = 'body' in object ? (object as R2ObjectBody).body : null;
  if (
    (condition && !body && method !== 'HEAD' && !range) ||
    condition
      ?.split(',')
      .some((value) => value.trim() === '*' || value.trim().replace(/^W\//, '') === object.httpEtag)
  ) {
    if (body) await body.cancel();
    return new Response(null, { status: 304, headers });
  }
  headers.set('Content-Length', String(object.size));
  if (method === 'HEAD') return new Response(null, { headers });

  const ifRange = incoming.get('If-Range');
  if (range && (!ifRange || ifRange === object.httpEtag)) {
    const part = byteRange(range, object.size);
    // Miniflare ignores malformed or unsatisfiable Range headers and returns a full body.
    if (!part || !body) {
      if (body) await body.cancel();
      headers.set('Content-Range', `bytes */${object.size}`);
      headers.set('Content-Length', '0');
      return new Response(null, { status: 416, headers });
    }

    headers.set('Content-Length', String(part.length));
    headers.set(
      'Content-Range',
      `bytes ${part.offset}-${part.offset + part.length - 1}/${object.size}`,
    );
    return new Response(body, { status: 206, headers });
  }
  // A stale If-Range requires the complete representation instead.
  if (range && body) await body.cancel();
  const full = range ? (await env.MEDIA.get(object.key))?.body : body;
  if (!full) return missing();
  const response = new Response(full, { headers });
  if (cacheable) locals.cfContext?.waitUntil(cache.put(request, response.clone()));
  return response;
};
export const HEAD = GET;
