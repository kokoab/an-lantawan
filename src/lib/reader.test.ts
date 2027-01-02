import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_BYTES } from '../core/media';
import { pdfValidator } from '../core/pdf-validation';
import { getIssueById } from '../db/queries/admin/issues';
import { issues, media } from '../db/schema';
import { testDb } from '../db/test-db';

const state = vi.hoisted(() => ({
  db: null as unknown,
  objects: new Map<string, Uint8Array>(),
  reads: 0,
}));
vi.mock('cloudflare:workers', () => ({
  env: {
    MEDIA: {
      put: async (key: string, value: ReadableStream | Uint8Array) => {
        state.objects.set(key, new Uint8Array(await new Response(value as BodyInit).arrayBuffer()));
      },
      delete: async (key: string | string[]) => {
        for (const name of [key].flat()) state.objects.delete(name);
      },
      head: async (key: string) => {
        state.reads++;
        const bytes = state.objects.get(key);
        return bytes ? { key, size: bytes.length, httpEtag: '"abc"' } : null;
      },
      get: async (key: string, opts?: { range?: Headers; onlyIf?: Headers }) => {
        state.reads++;
        const bytes = state.objects.get(key);
        if (!bytes) return null;
        const meta = { key, size: bytes.length, httpEtag: '"abc"' };
        if (opts?.onlyIf instanceof Headers && opts.onlyIf.get('If-None-Match') === meta.httpEtag)
          return meta;
        const data = opts?.range?.get('Range') === 'bytes=1-3' ? bytes.slice(1, 4) : bytes;
        return { ...meta, body: new Response(data as BodyInit).body };
      },
    },
  },
}));
vi.mock('../db/client', () => ({
  get db() {
    return state.db;
  },
}));
vi.mock('./admin', () => ({ record: vi.fn(), editorOf: () => ({ id: 400 }) }));

const { GET } = await import('../pages/media/[...key]');
const { POST } = await import('../pages/api/admin/pdf');
const { saveReader } = await import('./reader-save');
const { removeIssue } = await import('./issue-save');
const editor = {
  id: 400,
  name: 'Editor',
  email: 'editor@example.test',
  person: null,
  roleId: 2,
  permissions: [] as import('../core/newsroom').Permission[],
  avatarUrl: null,
};
const pdf = '%PDF-1.6\nbody\n%%EOF';
const key = 'uploads/file.pdf';
let context: ReturnType<typeof testDb>;
beforeEach(() => {
  context = testDb();
  context.sqlite.exec(
    "INSERT INTO editors (id,name,email) VALUES (400,'Editor','editor@example.test')",
  );
  state.db = context.db;
  state.objects.clear();
  state.reads = 0;
  vi.stubGlobal('caches', { default: {} });
  vi.stubGlobal(
    'FixedLengthStream',
    class extends TransformStream {
      constructor(length: number) {
        let written = 0;
        super({
          transform(chunk: Uint8Array, controller) {
            written += chunk.length;
            if (written > length) throw new Error('Upload exceeded its declared length');
            controller.enqueue(chunk);
          },
          flush() {
            if (written !== length) throw new Error('Upload ended early');
          },
        });
      }
    },
  );
});
afterEach(() => {
  context.sqlite.close();
  vi.unstubAllGlobals();
});

describe('R2 media route', () => {
  const get = (headers: Record<string, string>, method = 'GET') => {
    const url = new URL(`https://example.test/media/${key}`);
    return GET({
      params: { key },
      request: new Request(url, { headers, method }),
      url,
      locals: {},
    } as unknown as Parameters<typeof GET>[0]);
  };
  beforeEach(() => {
    state.objects.set(key, new TextEncoder().encode(pdf));
  });
  it('serves an exact range with one R2 call', async () => {
    const response = await get({ Range: 'bytes=1-3', 'If-Range': '"abc"' });
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes 1-3/${pdf.length}`);
    expect(await response.text()).toBe('PDF');
    expect(state.reads).toBe(1);
  });
  it('ignores a stale If-Range and returns the full body', async () => {
    const response = await get({ Range: 'bytes=1-3', 'If-Range': '"old"' });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(pdf);
  });
  it('returns validators, HEAD metadata and unsatisfiable ranges without a body', async () => {
    const cached = await get({ 'If-None-Match': '"abc"' });
    expect(cached.status).toBe(304);
    expect(cached.body).toBeNull();
    const head = await get({}, 'HEAD');
    expect(head.headers.get('Content-Length')).toBe(String(pdf.length));
    expect(head.body).toBeNull();
    const bad = await get({ Range: 'bytes=999-' });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('Content-Range')).toBe(`bytes */${pdf.length}`);
    expect(state.reads).toBe(3);
  });
});
describe('edge cache for media', () => {
  const kept = { match: vi.fn(), put: vi.fn(async () => {}) };
  const get = (name: string, headers: Record<string, string> = {}, query = '') => {
    state.objects.set(name, new TextEncoder().encode('file'));
    const url = new URL(`https://example.test/media/${name}${query}`);
    return GET({
      params: { key: name },
      request: new Request(url, { headers }),
      url,
      locals: { cfContext: { waitUntil() {} } },
    } as unknown as Parameters<typeof GET>[0]);
  };
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('caches', { default: kept });
  });
  it('reads PDFs and their page previews from R2 every time, so deleting them is final', async () => {
    for (const name of ['uploads/a.pdf', 'uploads/a.pdf.turns.jpg', 'uploads/A.PDF.turns.jpg']) {
      expect((await get(name)).status).toBe(200);
      expect((await get(name, {}, '?w=480')).status).toBe(200);
      state.objects.delete(name);
    }
    expect(kept.match).not.toHaveBeenCalled();
    expect(kept.put).not.toHaveBeenCalled();
  });
  it('makes browsers check page previews again before showing them', async () => {
    const name = 'uploads/a.pdf.turns.jpg';
    expect((await get(name)).headers.get('Cache-Control')).toBe('private, no-cache');
    const unchanged = await get(name, { 'If-None-Match': '"abc"' });
    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get('Cache-Control')).toBe('private, no-cache');
    for (const other of ['uploads/a.pdf', 'uploads/a.jpg'])
      expect((await get(other)).headers.get('Cache-Control')).toMatch(/immutable/);
  });
  it('still keeps whole photos, but not partial or conditional reads', async () => {
    for (const name of ['uploads/a.jpg', 'uploads/turns.jpg', 'wp/photo.png']) await get(name);
    expect(kept.match).toHaveBeenCalledTimes(3);
    expect(kept.put).toHaveBeenCalledTimes(3);
    await get('uploads/a.jpg', { Range: 'bytes=1-3' });
    await get('uploads/a.jpg', { 'If-None-Match': '"abc"' });
    expect(kept.match).toHaveBeenCalledTimes(3);
  });
});
describe('streaming issue uploads', () => {
  const send = (body: string, size = body.length) => {
    const url = new URL('https://example.test/api/admin/pdf?name=file.pdf');
    return POST({
      url,
      request: new Request(url, {
        method: 'POST',
        body,
        headers: { 'Content-Length': String(size) },
      }),
    } as Parameters<typeof POST>[0]);
  };
  it('validates split signatures and trailers without buffering the entire file', () => {
    const data = new TextEncoder().encode(`%PDF-1.7\n${'x'.repeat(4096)}\n%%EOF`);
    const check = pdfValidator(data.length);
    for (const byte of data) check(Uint8Array.of(byte));
    expect(() => check(Uint8Array.of(1))).toThrow();
  });
  it('rejects a wrong type, truncated PDF and oversized body', async () => {
    expect((await send('wrong file type')).status).toBe(422);
    expect((await send('%PDF-1.4\ntruncated')).status).toBe(422);
    expect((await send(pdf, MAX_BYTES.pdf + 1)).status).toBe(413);
    expect((await send(pdf, pdf.length + 2)).status).toBe(422);
    expect(state.objects.size).toBe(0);
  });
  it('persists a valid PDF and compensates for failed database writes', async () => {
    expect((await send(pdf)).status).toBe(200);
    const keys = [...state.objects.keys()];
    expect(keys).toHaveLength(1);
    context.sqlite.exec(
      "CREATE TRIGGER deny_upload BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT,'failed'); END;",
    );
    expect((await send(pdf)).status).toBe(422);
    expect([...state.objects.keys()]).toEqual(keys);
  });
});

it('handles conflicting, replaced, removed and deleted issue tracks', async () => {
  const { db } = context;
  const [file] = await db
    .insert(media)
    .values({ key, kind: 'pdf', mime: 'application/pdf', bytes: pdf.length })
    .returning();
  const [issue] = await db
    .insert(issues)
    .values({
      kind: 'newsletter',
      title: 'Example',
      slug: 'example',
      publishedOn: '2026-01-01',
      pdfId: file.id,
    })
    .returning();
  const track = new Uint8Array(512);
  track.set([255, 251, 144, 0]);
  const audio = new File([track], 'track.mp3');
  const values = { pageTurn: 'flip', backgroundColor: '#181716', pdfId: '', pages: '1' };
  const form = { values, files: { audio } };
  expect(await saveReader(db, issue, form, editor)).toBeNull();
  const first = await getIssueById(db, issue.id);
  expect([...state.objects.keys()]).toEqual([first.audioKey]);
  expect(await saveReader(db, issue, form, editor)).toMatch(/Someone changed/);
  expect([...state.objects.keys()]).toEqual([first.audioKey]);
  expect(await saveReader(db, first, form, editor)).toBeNull();
  const second = await getIssueById(db, issue.id);
  expect(second.audioKey).not.toBe(first.audioKey);
  expect([...state.objects.keys()]).toEqual([second.audioKey]);
  expect(
    await saveReader(db, second, { values: { ...values, remove_audio: 'on' }, files: {} }, editor),
  ).toBeNull();
  expect(state.objects.size).toBe(0);
  await saveReader(db, await getIssueById(db, issue.id), form, editor);
  expect(state.objects.size).toBe(1);
  await removeIssue(db, issue, editor);
  expect(state.objects.size).toBe(0);
});
