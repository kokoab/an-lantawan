import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteMedia } from '../db/queries/admin/media';
import { media } from '../db/schema';
import { testDb } from '../db/test-db';

const state = vi.hoisted(() => ({
  db: null as unknown,
  objects: new Map<string, Uint8Array>(),
  metadata: new Map<string, Record<string, string>>(),
  afterPut: async () => {},
}));
vi.mock('cloudflare:workers', () => ({
  env: {
    MEDIA: {
      list: async ({ prefix }: { prefix: string }) => ({
        objects: [...state.objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({
            key,
            size: state.objects.get(key)?.length,
            customMetadata: state.metadata.get(key),
          })),
      }),
      put: async (
        key: string,
        bytes: Uint8Array,
        options: { onlyIf: Headers; customMetadata: Record<string, string> },
      ) => {
        if (options.onlyIf.get('If-None-Match') === '*' && state.objects.has(key)) return null;
        state.objects.set(key, bytes);
        state.metadata.set(key, options.customMetadata);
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
  headers.set('Content-Type', 'application/octet-stream');
  const request = new Request(url, { method: 'POST', body: body as BodyInit, headers });
  return POST({ url, request } as Parameters<typeof POST>[0]);
}

beforeEach(async () => {
  context = testDb();
  state.db = context.db;
  state.objects.clear();
  state.metadata.clear();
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

// White VP8L tiles, 512 × 1024 and 512 × 24, with odd-sized chunks and RIFF padding.
const tile = Buffer.from(
  'UklGRjoAAABXRUJQVlA4TC0AAAAv/8H/AAfQ//73v/8BgUCyv/gIRfQ/4z//+c9//vOf//znP//5z3/+85///F8A',
  'base64',
);
const end = Buffer.from('UklGRiQAAABXRUJQVlA4TBcAAAAv/8EFAAfQ//73v/9hABLC//1SRP9T/wA=', 'base64');
const parts = [tile, tile, tile, tile, end];
const pack = Buffer.concat(parts);

it('activates only a matching pack and fitted image, then removes both with the PDF', async () => {
  const box = { width: 512, height: 4120, tiles: parts.map((part) => part.length) };
  const commit = (page = box) =>
    send(new TextEncoder().encode(JSON.stringify([page])), `id=${id}&index=1`);
  const fitted = createCanvas(224, 1800).encodeSync('webp', 90);
  expect((await send(fitted, `id=${id}&page=1`)).status).toBe(200);
  expect((await commit()).status).toBe(422);
  expect((await send(pack, `id=${id}&zoom=1`)).status).toBe(200);
  expect((await send(pack, `id=${id}&zoom=1`)).status).toBe(409);
  expect(state.objects.get(`${key}.p1.zoom`)).toEqual(new Uint8Array(pack));
  expect((await commit({ ...box, tiles: [...box.tiles].reverse() })).status).toBe(422);
  expect((await commit({ ...box, width: 4120, height: 512 })).status).toBe(422);
  expect((await commit({ ...box, tiles: box.tiles.map((size) => size + 2) })).status).toBe(422);
  expect((await commit()).status).toBe(200);
  await removeStored(key);
  expect(state.objects.size).toBe(0);
});

it('rejects incomplete, reordered, lossy and oversized zoom uploads', async () => {
  const query = `id=${id}&zoom=1`;
  for (const page of ['0', '49', '2&page=1', '2&index=1', 'x']) {
    expect((await send(pack, `id=${id}&zoom=${page}`)).status).toBe(422);
  }
  const lossy = Buffer.from(pack);
  lossy.write('VP8 ', 12);
  const badChunk = Buffer.from(pack);
  badChunk.writeUInt32LE(50, 16);
  for (const body of [
    lossy,
    badChunk,
    pack.slice(0, -1),
    Buffer.concat([...parts].reverse()),
    Buffer.concat([...parts, end]),
    Buffer.concat(Array(26).fill(tile)),
  ]) {
    expect((await send(body, query)).status).toBe(422);
  }
  expect((await send(pack, query, String(32 * 1024 * 1024 + 1))).status).toBe(413);
  expect(state.objects.size).toBe(0);
});

it('validates both tile grids independently before activating an HD page', async () => {
  // White 1019 × 1024 VP8L tile. Eight rows cover the same narrow page as the standard pack.
  const hdTile = Buffer.from(
    'UklGRlAAAABXRUJQVlA4TEMAAAAv+sP/AAfQ//73v/8BgUCyv/kERfQ/4z//+c9//vOf//znP//5z3/+85///Oc///nPf/7zn//85z//+c9//vOf//zfAA==',
    'base64',
  );
  const hd = Buffer.concat(Array(8).fill(hdTile));
  const box = {
    width: 512,
    height: 4120,
    tiles: parts.map((t) => t.length),
    hdTiles: Array(8).fill(hdTile.length),
  };
  const commit = () => send(new TextEncoder().encode(JSON.stringify([box])), `id=${id}&index=1`);
  const regular = `id=${id}&zoom=1`;
  const high = `${regular}&hd=1`;
  expect(
    (await send(createCanvas(224, 1800).encodeSync('webp', 90), `id=${id}&page=1`)).status,
  ).toBe(200);
  expect((await send(hd, regular)).status).toBe(422);
  expect((await send(pack, high)).status).toBe(422);
  expect((await send(pack, regular)).status).toBe(200);
  expect((await commit()).status).toBe(422);
  expect((await send(hd, high)).status).toBe(200);
  expect((await commit()).status).toBe(200);
  expect(state.objects.has(`${key}.p1.hd.zoom`)).toBe(true);
  await removeStored(key);
  expect(state.objects.size).toBe(0);
});
