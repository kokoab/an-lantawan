import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteMedia } from '../db/queries/admin/media';
import { media } from '../db/schema';
import { testDb } from '../db/test-db';

const state = vi.hoisted(() => ({
  db: null as unknown,
  objects: new Map<string, Uint8Array>(),
  afterPut: async () => {},
}));
vi.mock('cloudflare:workers', () => ({
  env: {
    MEDIA: {
      list: async ({ prefix }: { prefix: string }) => ({
        objects: [...state.objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      }),
      put: async (key: string, bytes: Uint8Array, options: { onlyIf: Headers }) => {
        if (options.onlyIf.get('If-None-Match') === '*' && state.objects.has(key)) return null;
        state.objects.set(key, bytes);
        await state.afterPut();
        return { key };
      },
      delete: async (key: string | string[]) => {
        for (const name of [key].flat()) state.objects.delete(name);
      },
    },
  },
}));
vi.mock('../db/client', () => ({
  get db() {
    return state.db;
  },
}));
vi.mock('./admin', async () => ({
  editorOf: () => ({ id: 400 }),
  idParam: (await import('../core/id')).idParam,
}));

const { POST } = await import('../pages/api/admin/pdf-preview');
const { removeStored } = await import('./uploads');

const key = 'uploads/2026/12/abc-issue.pdf';
const sheetKey = `${key}.turns.jpg`;
let context: ReturnType<typeof testDb>;
let id: number;

/** The headers of a baseline JPEG: enough for its type, size and end marker to be read. */
function jpeg(width: number, height: number) {
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const size = [height >> 8, height & 255, width >> 8, width & 255];
  const sof = [0xff, 0xc0, 0, 17, 8, ...size, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9]);
}

function send(body: Uint8Array, query = `id=${id}`, length: string | null = String(body.length)) {
  const url = new URL(`https://example.test/api/admin/pdf-preview?${query}`);
  const headers = new Headers(length === null ? {} : { 'Content-Length': length });
  const request = new Request(url, { method: 'POST', body: body as BodyInit, headers });
  return POST({ url, request } as Parameters<typeof POST>[0]);
}

beforeEach(async () => {
  context = testDb();
  state.db = context.db;
  state.objects.clear();
  state.afterPut = async () => {};
  const [row] = await context.db
    .insert(media)
    .values({ key, kind: 'pdf', mime: 'application/pdf', bytes: 10 })
    .returning();
  id = row.id;
});
afterEach(() => context.sqlite.close());

it('keeps a sheet beside the PDF named by the ID, whatever else the request says', async () => {
  const response = await send(jpeg(1536, 512), `id=${id}&key=uploads/other.pdf`);
  expect(response.status).toBe(200);
  expect([...state.objects.keys()]).toEqual([sheetKey]);
});

it('never replaces a sheet', async () => {
  await send(jpeg(1536, 512));
  const first = state.objects.get(sheetKey);
  expect((await send(jpeg(1536, 1024))).status).toBe(409);
  expect(state.objects.get(sheetKey)).toBe(first);
});

it('accepts only complete JPEGs on the page-turn grid', async () => {
  for (const height of [512, 1024, 6144]) {
    expect((await send(jpeg(1536, height))).status).toBe(200);
    state.objects.clear();
  }
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xd9]);
  const wrong = [
    jpeg(1536, 500),
    jpeg(1536, 640),
    jpeg(1536, 6656),
    jpeg(384, 512),
    jpeg(1536, 512).slice(0, -2),
    png,
    new TextEncoder().encode('<script>alert(1)</script>'),
  ];
  for (const body of wrong) expect((await send(body)).status).toBe(422);
  expect(state.objects.size).toBe(0);
});

it('bounds the size before reading the body', async () => {
  const body = jpeg(1536, 512);
  expect((await send(body, `id=${id}`, null)).status).toBe(411);
  expect((await send(body, `id=${id}`, String(8 * 1024 * 1024 + 1))).status).toBe(413);
  expect((await send(body, `id=${id}`, String(body.length + 1))).status).toBe(422);
  expect(state.objects.size).toBe(0);
});

it('refuses files that aren’t PDFs in the library', async () => {
  const [photo] = await context.db
    .insert(media)
    .values({ key: 'uploads/photo.jpg', kind: 'image', mime: 'image/jpeg', bytes: 10 })
    .returning();
  for (const query of [`id=${photo.id}`, 'id=999999', 'id=../x', ''])
    expect((await send(jpeg(1536, 512), query)).status).toBe(404);
  expect(state.objects.size).toBe(0);
});

it('goes when its PDF goes, even if the PDF is deleted during the write', async () => {
  await send(jpeg(1536, 512));
  await removeStored(key);
  expect(state.objects.size).toBe(0);

  state.afterPut = () => deleteMedia(context.db, id);
  expect((await send(jpeg(1536, 512))).status).toBe(404);
  expect(state.objects.size).toBe(0);
});

it('only enables fitted pages after all of them exist beside the right PDF', async () => {
  const webp = createCanvas(1200, 1800).encodeSync('webp', 90);
  const box = { width: 400, height: 600 };
  const index = new TextEncoder().encode(JSON.stringify([box, box]));
  const commit = () => send(index, `id=${id}&index=1`);
  expect((await send(webp, `id=${id}&page=2`)).status).toBe(200);
  expect((await commit()).status).toBe(422);
  expect(state.objects.has(`${key}.pages.json`)).toBe(false);
  expect((await send(webp, `id=${id}&page=1`)).status).toBe(200);
  expect((await send(webp, `id=${id}&page=1`)).status).toBe(409);
  expect((await commit()).status).toBe(200);
  expect([...state.objects.keys()]).toEqual([
    `${key}.p2.webp`,
    `${key}.p1.webp`,
    `${key}.pages.json`,
  ]);
  expect(state.objects.get(`${key}.pages.json`)).toEqual(index);
  await removeStored(key);
  expect(state.objects.size).toBe(0);
});

it('rejects invalid fitted pages and malformed indexes', async () => {
  const image = createCanvas(1800, 300).encodeSync('webp', 90);
  for (const page of ['0', '49', '2&index=1', 'x']) {
    expect((await send(image, `id=${id}&page=${page}`)).status).toBe(422);
  }
  for (const data of [image.slice(0, -1), jpeg(300, 300), new Uint8Array(10)]) {
    expect((await send(data, `id=${id}&page=1`)).status).toBe(422);
  }
  for (const text of ['{', '[]', '[{"width":0,"height":1}]']) {
    expect((await send(new TextEncoder().encode(text), `id=${id}&index=1`)).status).toBe(422);
  }
  expect(state.objects.size).toBe(0);
});
