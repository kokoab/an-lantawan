import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { imageSize } from 'image-size';
import { z } from 'zod';
import { sniff } from '../../../../core/media';
import { editorOf } from '../../../../lib/admin';

const max = 2 * 1024 * 1024;
const prefix = 'newsroom/logos/';
const keySchema = z.string().regex(/^[0-9a-f-]{36}\.(jpg|png|webp)$/);
const invalid = () =>
  Response.json(
    { ok: false, message: 'Choose a JPEG, PNG or WebP up to 2 MB and 4096 pixels per side.' },
    { status: 422 },
  );
export const POST: APIRoute = async (context) => {
  const editor = editorOf(context);
  if (!editor.permissions.includes('projects'))
    return Response.json(
      { ok: false, message: 'Ask a project manager to upload a logo.' },
      { status: 403 },
    );
  const length = Number(context.request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(length) || length <= 0 || length > max + 16384) return invalid();
  const form = await context.request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || file.size > max) return invalid();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = sniff(bytes);
  if (!detected || !['jpg', 'png', 'webp'].includes(detected.ext)) return invalid();
  try {
    const { width, height, type } = imageSize(bytes);
    if (!width || !height || width > 4096 || height > 4096 || type !== detected.ext)
      return invalid();
  } catch {
    return invalid();
  }
  const key = `${crypto.randomUUID()}.${detected.ext}`;
  await env.MEDIA.put(prefix + key, bytes, {
    httpMetadata: { contentType: detected.mime },
    customMetadata: { uploadedBy: String(editor.id) },
  });
  return Response.json({ ok: true, url: `/api/admin/newsroom/logo?key=${key}` });
};
export const GET: APIRoute = async ({ url }) => {
  const key = keySchema.safeParse(url.searchParams.get('key'));
  const object = key.success ? await env.MEDIA.get(prefix + key.data) : null;
  if (!object) return new Response('Logo unavailable.', { status: 404 });
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
