import type { APIRoute } from 'astro';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignedInEditor } from '../../db/queries/auth';
import { testDb } from '../../db/test-db';
import { POST } from '../../pages/api/admin/newsroom/facebook';

vi.mock('cloudflare:workers', () => ({
  env: { FACEBOOK_PAGE_ID: '123', FACEBOOK_PAGE_ACCESS_TOKEN: 'private-token' },
}));
vi.mock('../../db/client', () => ({
  get db() {
    return fixture.db;
  },
}));
const drive = vi.hoisted(() => ({
  folder: vi.fn(async () => 'parent'),
  download: vi.fn(async () => ({ bytes: Uint8Array.from([255, 216, 255, 0]), mime: 'image/jpeg' })),
}));
vi.mock('./google', async (load) => ({
  ...(await load<typeof import('./google')>()),
  connectDrive: async () => drive,
}));
const editor: SignedInEditor = {
  id: 400,
  name: 'Editor',
  email: 'editor@example.test',
  avatarUrl: null,
  roleId: 2,
  person: null,
  permissions: ['publish'],
};
const input = {
  id: 400,
  revision: 1,
  caption: 'Campus news',
  fileIds: [],
  confirmed: true,
  includeWebsite: false,
};
const url = 'https://www.facebook.com/123/posts/456';
const remote = vi.fn<typeof fetch>();
let fixture: ReturnType<typeof testDb>;
beforeEach(() => {
  fixture = testDb();
  fixture.sqlite.exec(`
    INSERT INTO editors(id,name,email) VALUES (400,'Editor','editor@example.test');
    INSERT INTO sections(id,name,slug) VALUES (400,'Test','test');
    INSERT INTO stories(id,section_id,title,slug,body,status) VALUES (400,400,'Campus','campus','{}','published');
    INSERT INTO newsroom_projects(id,name,prefix,year,logo,default_time,member_ids,reviewer_ids,columns) VALUES (400,'Test','TEST','2026','torch','18:00','[]','[]','[]');
    INSERT INTO newsroom_tickets(id,project_id,number,key,title,type,requirements,stage,location,assignees,reviewer_ids,story_id,updated_at,drive_folder_url)
    VALUES(400,400,1,'TEST-1','Coverage','News','','ready','','[]','[]',400,'2026-10-29T00:00:00.000Z','https://drive.google.com/drive/folders/folder400');
    INSERT INTO newsroom_files(id,ticket_id,person_id,name,url,kind,preview_url,at)
    VALUES(400,400,400,'test.jpg','https://drive.google.com/file/d/photo400/view','drive-image','/api/admin/newsroom/drive?id=400&preview=${'a'.repeat(64)}','2026-10-29T00:00:00.000Z');
  `);
  remote.mockReset().mockImplementation(async () => Response.json({ id: '123_456' }));
  vi.stubGlobal('fetch', remote);
  drive.download.mockClear();
});
afterEach(() => {
  fixture.sqlite.close();
  vi.unstubAllGlobals();
});
async function run(patch: Record<string, unknown> = {}, user = editor) {
  const body = JSON.stringify({ ...input, ...patch });
  const request = new Request('https://example.test/api/admin/newsroom/facebook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length) },
    body,
  });
  return POST({ request, locals: { editor: user } } as Parameters<APIRoute>[0]);
}
const state = () =>
  fixture.sqlite
    .prepare('select stage,channels,facebook_urls,website_url from newsroom_tickets where id=400')
    .get();

describe('Facebook Page publishing', () => {
  it('requires publish permission and explicit confirmation, even for text only', async () => {
    expect((await run({}, { ...editor, permissions: [] })).status).toBe(403);
    for (const patch of [
      { confirmed: false },
      { caption: ' ' },
      { fileIds: [400, 400] },
      { fileIds: Array.from({ length: 11 }, (_, i) => i + 1) },
      { includeWebsite: true },
      { revision: 2 },
    ]) {
      expect((await run(patch)).ok).toBe(false);
    }
    expect(remote).not.toHaveBeenCalled();
  });
  it.each([
    'update newsroom_projects set archived=1',
    'update newsroom_tickets set backlog=1',
    "update newsroom_tickets set stage='review'",
  ])('blocks invalid ticket state %s', async (sql) => {
    fixture.sqlite.exec(sql);
    expect((await run()).ok).toBe(false);
    expect(remote).not.toHaveBeenCalled();
  });
  it('never sends a comment image or a file from another ticket', async () => {
    fixture.sqlite.exec(`
      INSERT INTO newsroom_tickets(id,project_id,number,key,title,type,requirements,stage,location,assignees,reviewer_ids,updated_at)
      SELECT 401,project_id,2,'TEST-2',title,type,requirements,stage,location,assignees,reviewer_ids,updated_at FROM newsroom_tickets WHERE id=400;
      INSERT INTO newsroom_files(id,ticket_id,person_id,name,url,kind,preview_url,at)
      SELECT 401,401,person_id,name,url,kind,preview_url,at FROM newsroom_files WHERE id=400;
      UPDATE newsroom_files SET kind='drive-comment-image' WHERE id=400;
    `);
    for (const fileIds of [[400], [401]]) expect((await run({ fileIds })).ok).toBe(false);
    expect(drive.download).not.toHaveBeenCalled();
    expect(remote).not.toHaveBeenCalled();
  });
  it('uploads temporary photos privately and records both channels atomically', async () => {
    fixture.sqlite.exec("update newsroom_tickets set website_url='/test/campus'");
    remote.mockResolvedValueOnce(Response.json({ id: '789' }));
    const response = await run({ fileIds: [400], includeWebsite: true });
    expect(await response.json()).toEqual({ ok: true, url });
    expect(
      fixture.sqlite.prepare('select caption from newsroom_tickets where id=400').get()?.caption,
    ).toBe(input.caption);
    const [[photo, upload], [feed, post]] = remote.mock.calls;
    expect(photo).toBe('https://graph.facebook.com/v27.0/123/photos');
    expect(upload?.headers).toEqual({ Authorization: 'Bearer private-token' });
    const form = upload?.body as FormData;
    expect(form.get('source')).toBeInstanceOf(Blob);
    expect(form.get('temporary')).toBe('true');
    expect(form.get('published')).toBe('false');
    expect(feed).toBe('https://graph.facebook.com/v27.0/123/feed');
    expect(Object.fromEntries(post?.body as URLSearchParams)).toEqual({
      message: input.caption,
      'attached_media[0]': '{"media_fbid":"789"}',
    });
    expect(state()).toEqual({
      stage: 'published',
      channels: '["website","facebook"]',
      facebook_urls: JSON.stringify([url]),
      website_url: '/test/campus',
    });
  });
  it('stages ten photos in the selected order before one feed request', async () => {
    const fileIds = Array.from({ length: 10 }, (_, i) => 409 - i);
    for (const id of fileIds) {
      if (id !== 400)
        fixture.sqlite
          .prepare(`INSERT INTO newsroom_files(id,ticket_id,person_id,name,url,kind,preview_url,at)
      SELECT ?,ticket_id,person_id,name,?,kind,preview_url,at FROM newsroom_files WHERE id=400`)
          .run(id, `https://drive.google.com/file/d/photo${id}/view`);
      remote.mockResolvedValueOnce(Response.json({ id: String(id) }));
    }
    expect((await run({ fileIds })).ok).toBe(true);
    expect(remote).toHaveBeenCalledTimes(11);
    const post = remote.mock.calls[10][1]?.body as URLSearchParams;
    for (const [index, id] of fileIds.entries()) {
      expect(drive.download).toHaveBeenNthCalledWith(
        index + 1,
        'parent',
        `https://drive.google.com/file/d/photo${id}/view`,
        expect.any(String),
        10 * 1024 * 1024,
      );
      expect(post.get(`attached_media[${index}]`)).toBe(JSON.stringify({ media_fbid: String(id) }));
    }
  });
  it('rejects unsupported WebP before sending it to Facebook', async () => {
    drive.download.mockResolvedValueOnce({
      bytes: new TextEncoder().encode('RIFF0000WEBP'),
      mime: 'image/webp',
    });
    expect((await run({ fileIds: [400] })).ok).toBe(false);
    expect(remote).not.toHaveBeenCalled();
  });
  it.each([
    ['456_999', 200],
    ['123_456', 500],
    ['invalid', 200],
  ] as const)('retains the claim on unexpected result %s (%d)', async (id, status) => {
    remote.mockResolvedValueOnce(Response.json({ id }, { status }));
    expect((await run()).status).toBe(409);
    expect((await run()).status).toBe(409);
    expect(remote).toHaveBeenCalledTimes(1);
  });
  it('serializes concurrent sends and replays completed requests without reposting', async () => {
    const responses = await Promise.all([run(), run()]);
    expect(responses.some((r) => r.ok)).toBe(true);
    expect(await (await run()).json()).toEqual({ ok: true, url });
    expect((await run({ caption: 'Something else' })).ok).toBe(false);
    expect(remote).toHaveBeenCalledTimes(1);
  });
  it('retains uncertainty after timeout, including after edits', async () => {
    remote.mockRejectedValueOnce(Error('private-token'));
    const response = await run();
    expect(await response.text()).not.toContain('private-token');
    fixture.sqlite.exec('update newsroom_tickets set revision=2');
    expect((await run({ revision: 2 })).status).toBe(409);
    expect(remote).toHaveBeenCalledTimes(1);
  });
  it('can retry a definitive rejection without touching the live website', async () => {
    fixture.sqlite.exec("update newsroom_tickets set website_url='/test/campus'");
    remote.mockResolvedValueOnce(
      Response.json({ error: { code: 190, message: 'private-token' } }, { status: 400 }),
    );
    const response = await run({ includeWebsite: true });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('private-token');
    expect(state()).toMatchObject({ stage: 'ready', website_url: '/test/campus' });
    expect((await run({ includeWebsite: true })).ok).toBe(true);
  });
  it('aborts before feed if the ticket changes during photo upload', async () => {
    remote.mockImplementationOnce(async () => {
      fixture.sqlite.exec('update newsroom_tickets set revision=2');
      return Response.json({ id: '789' });
    });
    expect((await run({ fileIds: [400] })).status).toBe(409);
    expect(remote).toHaveBeenCalledTimes(1);
    expect((await run({ revision: 2 })).ok).toBe(true);
  });
  it('does not overwrite concurrent edits during the public request', async () => {
    remote.mockImplementationOnce(async () => {
      fixture.sqlite.exec('update newsroom_tickets set revision=2');
      return Response.json({ id: '123_456' });
    });
    expect(await (await run()).text()).toContain(url);
    expect(state()).toMatchObject({ stage: 'ready', facebook_urls: '[]' });
    expect((await run({ revision: 2 })).ok).toBe(false);
    expect(remote).toHaveBeenCalledTimes(1);
  });
  it('recovers the receipt if local activity insertion rolls back the ticket', async () => {
    fixture.sqlite.exec(
      "create trigger fail before insert on newsroom_activity begin select raise(abort,'failed'); end",
    );
    expect((await run()).status).toBe(409);
    expect(state()).toMatchObject({ stage: 'ready', facebook_urls: '[]' });
    fixture.sqlite.exec('drop trigger fail');
    expect(await (await run()).json()).toEqual({ ok: true, url });
    expect(remote).toHaveBeenCalledTimes(1);
  });
});
