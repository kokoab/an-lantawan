import type { APIContext } from 'astro';
import { expect, it, vi } from 'vitest';

const objects = vi.hoisted(
  () => new Map<string, { body: Uint8Array; httpMetadata: { contentType: string } }>(),
);
vi.mock('cloudflare:workers', () => ({
  env: {
    MEDIA: {
      put: async (
        key: string,
        body: Uint8Array,
        options: { httpMetadata: { contentType: string } },
      ) => {
        objects.set(key, { body, httpMetadata: options.httpMetadata });
      },
      get: async (key: string) => objects.get(key),
    },
  },
}));
vi.mock('./admin', () => ({ editorOf: (context: APIContext) => context.locals.editor }));
const { POST, GET } = await import('../pages/api/admin/newsroom/logo');
async function upload(body: Uint8Array<ArrayBuffer>, allowed = true) {
  const data = new FormData();
  data.set('file', new File([body], 'logo.png', { type: 'image/png' }));
  const request = new Request('https://example.test/api/admin/newsroom/logo', {
    method: 'POST',
    body: data,
  });
  request.headers.set('content-length', String((await request.clone().arrayBuffer()).byteLength));
  return POST({
    request,
    locals: { editor: { id: 401, permissions: allowed ? ['projects'] : [] } },
  } as unknown as APIContext);
}
it('stores validated logo bytes outside the public upload namespace', async () => {
  const png = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    ),
    (c) => c.charCodeAt(0),
  );
  expect((await upload(png, false)).status).toBe(403);
  expect((await upload(new TextEncoder().encode('<svg/>'))).status).toBe(422);
  expect((await upload(png.slice(0, 9))).status).toBe(422);
  expect((await upload(new Uint8Array(2097153))).status).toBe(422);
  expect(objects.size).toBe(0);
  const response = await upload(png);
  expect(response.status).toBe(200);
  const { url } = (await response.json()) as { url: string };
  expect([...objects.keys()][0]).toMatch(/^newsroom\/logos\//);
  const image = await GET({ url: new URL(url, 'https://example.test') } as APIContext);
  expect(image.headers.get('Content-Type')).toBe('image/png');
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(png);
  const invalid = await GET({
    url: new URL('https://example.test/api/admin/newsroom/logo?key=../../uploads/photo.png'),
  } as APIContext);
  expect(invalid.status).toBe(404);
});
