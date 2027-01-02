import type { APIRoute } from 'astro';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newsroomSnapshot } from '../../db/queries/admin/newsroom';
import type { SignedInEditor } from '../../db/queries/auth';
import { testDb } from '../../db/test-db';
import * as drive from '../../pages/api/admin/newsroom/drive';
import * as facebook from '../../pages/api/admin/newsroom/facebook';
import * as history from '../../pages/api/admin/newsroom/history';
import * as website from '../../pages/api/admin/newsroom/website';
import { storeUpload } from '../uploads';
import { workingFile } from './files';

const env = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('cloudflare:workers', () => ({ env }));
vi.mock('../../db/client', () => ({
  get db() {
    return fixture.db;
  },
}));
let fixture: ReturnType<typeof testDb>;
const editor: SignedInEditor = {
  id: 400,
  name: 'Editor',
  email: 'editor@example.test',
  avatarUrl: null,
  roleId: 2,
  person: null,
  permissions: ['stories', 'publish', 'media', 'tickets'],
};
const staff: SignedInEditor = {
  ...editor,
  id: 401,
  permissions: [],
  person: { id: 400, name: 'Editor' },
};
const config = {
  DRIVE_CLIENT_ID: 'client',
  DRIVE_CLIENT_SECRET: 'secret',
  DRIVE_REFRESH_TOKEN: 'token',
  DRIVE_FOLDER_ID: 'rootFolder',
};
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  ),
);
const hash = Buffer.from(await crypto.subtle.digest('SHA-256', png)).toString('hex');
const put = vi.fn();
const remote = vi.fn<typeof fetch>();
const body = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Coverage' }] }],
};
const websiteData = { id: 400, storyId: 400, fileIds: [] as number[] };
const approved = {
  ...websiteData,
  fileIds: [400],
  imageDetails: [{ fileId: 400, alt: 'The campus', caption: 'Photo by staff' }],
};
const stored = new Map<string, unknown>();
const folder = {
  id: 'folder400',
  mimeType: 'application/vnd.google-apps.folder',
  parents: ['rootFolder'],
  trashed: false,
  appProperties: { newsroomKey: 'folder-400' },
};
const photo = {
  id: 'photo400',
  mimeType: 'image/png',
  parents: [folder.id],
  trashed: false,
  appProperties: { newsroomKey: hash },
  size: String(png.length),
  capabilities: { canDownload: true },
};
beforeEach(() => {
  fixture = testDb();
  fixture.sqlite.exec(`
    INSERT INTO editors(id,name,email) VALUES (400,'Editor','editor@example.test'),(401,'Staff','staff@example.test');
    INSERT INTO sections(id,name,slug) VALUES (400,'Test','test');
    INSERT INTO stories(id,section_id,title,slug,body) VALUES (400,400,'Campus','campus','${JSON.stringify(body)}');
    INSERT INTO newsroom_projects(id,name,prefix,year,logo,default_time,member_ids,reviewer_ids,columns) VALUES (400,'Test','TEST','2026','torch','18:00','[]','[]','[]');
    INSERT INTO newsroom_tickets(id,project_id,number,key,title,type,requirements,stage,location,assignees,reviewer_ids,story_id,updated_at,drive_folder_url)
    VALUES(400,400,1,'TEST-1','Coverage','News','','ready','','[]','[]',400,'2026-10-29T00:00:00.000Z','https://drive.google.com/drive/folders/folder400');
    INSERT INTO newsroom_files(id,ticket_id,person_id,name,url,kind,preview_url,at)
    VALUES(400,400,400,'test.png','https://drive.google.com/file/d/photo400/view','drive-image','/api/admin/newsroom/drive?id=400&preview=${hash}','2026-10-29T00:00:00.000Z');
  `);
  stored.clear();
  put.mockReset().mockImplementation((key, _, options) => {
    if (stored.has(key) && options.onlyIf) return null;
    stored.set(key, options);
    return { key };
  });
  Object.assign(env, config, {
    MEDIA: {
      put,
      head: vi.fn((key) => stored.get(key)),
      delete: vi.fn((key) => stored.delete(key)),
    },
  });
  remote.mockReset().mockImplementation(async (address) => {
    const url = new URL(String(address));
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'access' });
    if (url.pathname.endsWith('/folder400')) return Response.json(folder);
    if (url.pathname.endsWith('/photo400'))
      return url.searchParams.has('alt') ? new Response(png) : Response.json(photo);
    throw Error('Unexpected request');
  });
  vi.stubGlobal('fetch', remote);
});
afterEach(() => {
  fixture.sqlite.close();
  vi.unstubAllGlobals();
  for (const key of Object.keys(env)) delete env[key];
});
async function run(route: APIRoute, query = '', data?: unknown, user = editor) {
  const url = new URL(`https://example.test/api/admin/newsroom/${query}`);
  const form = data instanceof FormData;
  const headers = new Headers({ Origin: url.origin });
  if (data) {
    headers.set('Content-Length', '2048');
    if (!form) headers.set('Content-Type', 'application/json');
  }
  const request = new Request(url, {
    method: data ? 'POST' : 'GET',
    headers,
    body: form ? data : JSON.stringify(data),
  });
  return fixture.invocation(async () =>
    route({ request, url, locals: { editor: user } } as Parameters<APIRoute>[0]),
  );
}
function upload(file?: File, action = 'upload') {
  const form = new FormData();
  form.set('id', '400');
  form.set('action', action);
  if (file) form.set('file', file);
  return form;
}
describe('Newsroom service boundaries', () => {
  it('reports disconnected providers and keeps website-only publication usable', async () => {
    delete env.DRIVE_REFRESH_TOKEN;
    expect(await (await run(drive.GET)).json()).toEqual({ ok: true, configured: false });
    expect((await run(drive.POST, '', upload(undefined, 'folder'))).status).toBe(503);
    expect((await run(facebook.GET, '?id=400')).status).toBe(503);
    expect(await (await run(website.POST, '', websiteData)).json()).toEqual({
      ok: true,
      url: '/test/campus',
    });
    expect(remote).not.toHaveBeenCalled();
  });
  it('refuses forged attribution, arbitrary sources, other ticket IDs and archived projects before any external work', async () => {
    expect((await run(drive.GET, `?id=400&preview=${hash}`, undefined, staff)).status).toBe(403);
    expect((await run(drive.POST, '', upload(undefined, 'folder'), staff)).status).toBe(403);
    expect((await run(drive.GET, '?id=400&preview=https://example.test')).ok).toBe(false);
    expect((await run(website.POST, '', { ...websiteData, storyId: 401 })).ok).toBe(false);
    expect(
      (await run(website.POST, '', approved, { ...editor, permissions: ['publish', 'stories'] }))
        .status,
    ).toBe(403);
    expect((await run(website.POST, '', approved, staff)).status).toBe(403);
    expect((await run(facebook.GET, '?id=400', undefined, staff)).status).toBe(403);
    fixture.sqlite.exec('UPDATE newsroom_projects SET archived=1');
    expect((await run(drive.POST, '', upload(undefined, 'document'))).status).toBe(409);
    expect((await run(website.POST, '', approved)).status).toBe(409);
    expect(remote).not.toHaveBeenCalled();
  });
  it('rejects bogus images and disguised script uploads before creating a folder', async () => {
    for (const file of [
      new File(['<script>'], 'bad.png', { type: 'image/png' }),
      new File([png], 'bad.html'),
      new File([''], 'bad.jpg'),
    ]) {
      expect((await run(drive.POST, '', upload(file))).status).toBe(422);
    }
    expect(remote).not.toHaveBeenCalled();
  });
  it('serves only ticket-bound, parent-checked original images with private headers', async () => {
    const response = await run(drive.GET, `?id=400&preview=${hash}`);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
    remote
      .mockResolvedValueOnce(Response.json({ access_token: 'access' }))
      .mockResolvedValueOnce(Response.json({ ...folder, parents: ['wrong'] }));
    expect((await run(drive.GET, `?id=400&preview=${hash}`)).ok).toBe(false);
    remote
      .mockResolvedValueOnce(Response.json({ access_token: 'access' }))
      .mockResolvedValueOnce(Response.json(folder))
      .mockResolvedValueOnce(Response.json({ ...photo, parents: ['other'] }));
    expect((await run(website.POST, '', approved)).ok).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });
  it('rejects non-ready, incomplete or unapproved stories before import', async () => {
    expect((await run(website.POST, '', { ...approved, imageDetails: [] })).ok).toBe(false);
    fixture.sqlite.exec("UPDATE newsroom_tickets SET stage='todo'");
    expect((await run(website.POST, '', approved)).ok).toBe(false);
    fixture.sqlite.exec("UPDATE newsroom_tickets SET stage='ready'; UPDATE stories SET title=''");
    expect((await run(website.POST, '', approved)).ok).toBe(false);
    expect(remote).not.toHaveBeenCalled();
  });
  it('publishes once with image, version, library record and credit, leaves the ticket ready', async () => {
    for (let i = 0; i < 2; i++)
      expect(await (await run(website.POST, '', approved)).json()).toEqual({
        ok: true,
        url: '/test/campus',
      });
    const sql = fixture.sqlite;
    const article = sql.prepare('select status,body from stories WHERE id=400').get();
    expect(article?.status).toBe('published');
    expect(JSON.parse(String(article?.body)).content).toEqual([
      ...body.content,
      {
        type: 'image',
        attrs: expect.objectContaining({ alt: 'The campus', caption: 'Photo by staff' }),
      },
    ]);
    expect(sql.prepare('select * from media').all()).toHaveLength(1);
    expect(sql.prepare('select * from story_media').all()).toHaveLength(1);
    expect(sql.prepare('select * from story_versions').all()).toHaveLength(2);
    expect(sql.prepare('select stage,website_url from newsroom_tickets').get()).toMatchObject({
      stage: 'ready',
      website_url: '/test/campus',
    });
    expect(put).toHaveBeenCalledTimes(1);
  });
  it('uses conditional storage for concurrent retries and preserves ordinary upload behavior', async () => {
    const file = new File([png], 'photo.png');
    const retry = () => storeUpload(fixture.db, file, 400, { want: 'image', newsroomFileId: 400 });
    const [a, b] = await Promise.all([retry(), retry()]);
    expect(a.ok && b.ok && a.media.id === b.media.id).toBe(true);
    expect(stored.size).toBe(1);
    await storeUpload(fixture.db, file, 400);
    await storeUpload(fixture.db, file, 400);
    expect(stored.size).toBe(3);
  });
});

describe('Integration workflows', () => {
  it('hides Drive in snapshot, ticket detail, activity and project archives without hiding other links or ticket details', async () => {
    fixture.sqlite.exec(`
      INSERT INTO newsroom_activity(ticket_id,person_id,at,kind,text) VALUES(400,400,'2026-11-01','file','added test.png.');
      INSERT INTO newsroom_files(ticket_id,person_id,name,url,kind,at) VALUES
        (400,400,'Notes','https://example.test/note','link','2026-11-01'),
        (400,400,'Private','https://docs.google.com/document/d/private/edit','link','2026-11-01');`);
    const data = await newsroomSnapshot(fixture.db, staff);
    expect(data.tickets[0]).toMatchObject({
      title: 'Coverage',
      driveFolderUrl: null,
      files: [{ name: 'Notes' }],
    });
    expect(JSON.stringify(data)).not.toMatch(
      /test\.png|drive\.google|docs\.google|folder400|photo400/,
    );
    for (const query of ['?ticketId=400&detail=1', '?ticketId=400', '?projectId=400&tickets=1']) {
      const result = await run(history.GET, query, undefined, staff);
      expect(result.ok).toBe(true);
      expect(await result.text()).not.toMatch(
        /test\.png|drive\.google|docs\.google|folder400|photo400/,
      );
    }
    for (const assignment of [
      `assignees='[{"personId":401,"duty":"Draft"}]'`,
      `assignees='[]',reviewer_ids='[401]'`,
    ]) {
      fixture.sqlite.exec(`UPDATE newsroom_tickets SET ${assignment}`);
      expect((await newsroomSnapshot(fixture.db, staff)).tickets[0].files).toHaveLength(3);
      expect(await (await run(history.GET, '?ticketId=400', undefined, staff)).text()).toContain(
        'test.png',
      );
      expect((await run(drive.GET, `?id=400&preview=${hash}`, undefined, staff)).ok).toBe(true);
    }
  });
  it('blocks concurrent event folder creation and releases a failed attempt for retry', async () => {
    fixture.sqlite.exec(`
      INSERT INTO newsroom_project_events(id,project_id,name,drive_pending_until)
        VALUES (400,400,'Dance Dayo',9999999999999);
    `);
    const eventRequest = upload(undefined, 'event-folder');
    eventRequest.set('projectId', '400');
    expect((await run(drive.POST, '', eventRequest)).status).toBe(409);
    expect(remote).toHaveBeenCalledTimes(1);
    fixture.sqlite.exec('UPDATE newsroom_project_events SET drive_pending_until=1');
    expect((await run(drive.POST, '', eventRequest)).status).toBe(502);
    expect(
      fixture.sqlite.prepare('SELECT drive_pending_until FROM newsroom_project_events').get(),
    ).toEqual({ drive_pending_until: null });
  });
  it('nests a ticket folder and Doc under one reusable project event folder', async () => {
    fixture.sqlite.exec(`
      INSERT INTO newsroom_project_events(id,project_id,name) VALUES (400,400,'Dance Dayo');
      UPDATE newsroom_tickets SET drive_folder_url=NULL,event_id=400;
      DELETE FROM newsroom_files;
    `);
    const eventRequest = upload(undefined, 'event-folder');
    eventRequest.set('projectId', '400');
    expect((await run(drive.POST, '', eventRequest, staff)).status).toBe(403);
    expect(remote).not.toHaveBeenCalled();
    const group = { ...folder, id: 'group400', appProperties: { newsroomKey: 'event-400-400' } };
    const child = { ...folder, parents: [group.id] };
    const doc = {
      ...folder,
      id: 'document400',
      parents: [child.id],
      mimeType: 'application/vnd.google-apps.document',
      appProperties: { newsroomKey: 'doc-400' },
    };
    const created: unknown[] = [];
    remote.mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      if (url.hostname === 'oauth2.googleapis.com')
        return Response.json({ access_token: 'access' });
      if (url.pathname.endsWith('/group400')) return Response.json(group);
      if (url.pathname.endsWith('/folder400')) return Response.json(child);
      if (url.searchParams.has('q')) return Response.json({ files: [] });
      created.push(JSON.parse(String(init?.body)));
      return Response.json([group, child, doc][created.length - 1]);
    });
    for (let i = 0; i < 2; i++) {
      expect(await (await run(drive.POST, '', eventRequest)).json()).toEqual({
        ok: true,
        url: 'https://drive.google.com/drive/folders/group400',
      });
    }
    expect((await run(drive.POST, '', upload(undefined, 'document'))).ok).toBe(true);
    expect(created).toEqual([
      {
        name: 'Dance Dayo',
        parents: ['rootFolder'],
        mimeType: group.mimeType,
        appProperties: group.appProperties,
      },
      {
        name: 'TEST-1 · Coverage',
        parents: [group.id],
        mimeType: child.mimeType,
        appProperties: child.appProperties,
      },
      {
        name: 'Coverage',
        parents: [child.id],
        mimeType: doc.mimeType,
        appProperties: doc.appProperties,
      },
    ]);
    fixture.sqlite.exec('UPDATE newsroom_tickets SET event_id=NULL');
    expect((await run(drive.POST, '', upload(undefined, 'folder'))).ok).toBe(true);
    group.appProperties.newsroomKey = 'event-401-400';
    expect((await run(drive.POST, '', upload(undefined, 'folder'))).status).toBe(409);
    expect(created).toHaveLength(3);
  });
  it('creates a restricted folder and titled Google Doc, recovers an existing one without another attachment', async () => {
    fixture.sqlite.exec(
      'UPDATE newsroom_tickets SET drive_folder_url=NULL; DELETE FROM newsroom_files',
    );
    const doc = {
      id: 'document400',
      parents: ['folder400'],
      mimeType: 'application/vnd.google-apps.document',
      trashed: false,
      appProperties: { newsroomKey: 'doc-400' },
    };
    const created: unknown[] = [];
    remote.mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      if (url.hostname === 'oauth2.googleapis.com')
        return Response.json({ access_token: 'access' });
      if (url.pathname.endsWith('/folder400')) return Response.json(folder);
      if (url.searchParams.has('q'))
        return Response.json({ files: created.length === 2 ? [doc] : [] });
      created.push(JSON.parse(String(init?.body)));
      return Response.json(created.length === 1 ? folder : doc);
    });
    for (let i = 0; i < 2; i++) {
      const result = await run(drive.POST, '', upload(undefined, 'document'));
      expect(await result.json()).toEqual({
        ok: true,
        url: 'https://docs.google.com/document/d/document400/edit',
      });
    }
    expect(created).toEqual([
      {
        name: 'TEST-1 · Coverage',
        parents: ['rootFolder'],
        mimeType: folder.mimeType,
        appProperties: folder.appProperties,
      },
      {
        name: 'Coverage',
        parents: ['folder400'],
        mimeType: doc.mimeType,
        appProperties: doc.appProperties,
      },
    ]);
    expect(fixture.sqlite.prepare('SELECT kind FROM newsroom_files').all()).toEqual([
      { kind: 'drive-document' },
    ]);
  });
  it('uploads only to the Google session URL and never forwards its bearer or follows redirects', async () => {
    fixture.sqlite.exec('DELETE FROM newsroom_files');
    const file = new File([png], 'campus.png');
    const prepare = (location: string) =>
      remote
        .mockResolvedValueOnce(Response.json({ access_token: 'access' }))
        .mockResolvedValueOnce(Response.json(folder))
        .mockResolvedValueOnce(Response.json({ files: [] }))
        .mockResolvedValueOnce(new Response(null, { headers: { Location: location } }));
    prepare('https://example.test/upload/drive/v3/files');
    expect((await run(drive.POST, '', upload(file))).status).toBe(502);
    expect(remote).toHaveBeenCalledTimes(4);
    prepare('https://www.googleapis.com/upload/drive/v3/files?upload_id=1').mockResolvedValueOnce(
      Response.json(photo),
    );
    expect((await run(drive.POST, '', upload(file))).ok).toBe(true);
    const last = remote.mock.calls.at(-1)?.[1];
    expect(last?.method).toBe('PUT');
    expect(last?.redirect).toBe('error');
    expect(new Headers(last?.headers).has('Authorization')).toBe(false);
    expect(last?.body).toEqual(png);
    expect(fixture.sqlite.prepare('SELECT kind,preview_url FROM newsroom_files').get()).toEqual({
      kind: 'drive-image',
      preview_url: `/api/admin/newsroom/drive?id=400&preview=${hash}`,
    });
  });
  it('rejects moved, replaced and oversized assets before any library writes', async () => {
    for (const [item, content] of [
      [{ ...photo, size: '10485761' }, png],
      [photo, new Uint8Array(png.length)],
      [photo, new Uint8Array(png.length + 1)],
    ] as const) {
      remote
        .mockReset()
        .mockResolvedValueOnce(Response.json({ access_token: 'access' }))
        .mockResolvedValueOnce(Response.json(folder))
        .mockResolvedValueOnce(Response.json(item))
        .mockResolvedValueOnce(new Response(content));
      expect((await run(website.POST, '', approved)).ok).toBe(false);
    }
    expect(put).not.toHaveBeenCalled();
  });
  it('rolls the article and ticket back together after a concurrent save, then reuses the approved copy on retry', async () => {
    const { sqlite } = fixture;
    put.mockImplementationOnce((key, _, options) => {
      stored.set(key, options);
      sqlite.exec("UPDATE stories SET title='Revised',revision=revision+1 WHERE id=400");
      return { key };
    });
    expect((await run(website.POST, '', approved)).status).toBe(409);
    expect(
      sqlite.prepare('SELECT website_url FROM newsroom_tickets').get()?.website_url,
    ).toBeNull();
    expect(sqlite.prepare('SELECT status FROM stories').get()?.status).toBe('draft');
    expect(sqlite.prepare('SELECT * FROM story_media').all()).toHaveLength(0);
    expect((await run(website.POST, '', approved)).ok).toBe(true);
    expect(sqlite.prepare('SELECT * FROM media').all()).toHaveLength(1);
    expect(sqlite.prepare('SELECT title FROM stories').get()?.title).toBe('Revised');
    expect(stored.size).toBe(1);
  });
  it('limits draft search and keeps scheduled or archived stories unchanged', async () => {
    fixture.sqlite.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1000)
      INSERT INTO stories(section_id,title,slug,body) SELECT 400,'Campus '||x,'test-'||x,'{}' FROM n;`);
    const result = await run(website.GET, '?q=Campus');
    expect(((await result.json()) as { stories: unknown[] }).stories).toHaveLength(25);
    expect((await run(website.GET, '?q=Campus', undefined, staff)).status).toBe(403);
    for (const status of ['scheduled', 'archived']) {
      fixture.sqlite.prepare('UPDATE stories SET status=? WHERE id=400').run(status);
      expect((await run(website.POST, '', websiteData)).status).toBe(409);
    }
  });
  it('suggests approved hosts, prioritizes matching captions and never publishes to Facebook', async () => {
    Object.assign(env, { FACEBOOK_PAGE_ID: '123', FACEBOOK_PAGE_ACCESS_TOKEN: 'private' });
    fixture.sqlite.exec("UPDATE newsroom_tickets SET caption='Campus news'");
    remote.mockResolvedValueOnce(
      Response.json({
        data: [
          {
            permalink_url: 'https://www.facebook.com/123/posts/21',
            created_time: '2026-11-01T10:00:00+0000',
            message: 'Other',
          },
          {
            permalink_url: 'https://www.facebook.com/123/posts/20',
            created_time: '2026-11-01T09:00:00+0000',
            message: 'Campus news',
          },
          {
            permalink_url: 'https://facebook.com.example.test',
            created_time: '2026-11-01T11:00:00+0000',
            message: 'Spoof',
          },
          { permalink_url: 'broken', created_time: '2026-11-01T11:00:00+0000' },
        ],
      }),
    );
    const result = await run(facebook.GET, '?id=400');
    expect(
      ((await result.json()) as { posts: { text: string }[] }).posts.map((p) => p.text),
    ).toEqual(['Campus news', 'Other']);
    expect(remote).toHaveBeenCalledTimes(1);
    const [url, init] = remote.mock.calls[0];
    expect(String(url)).toContain('https://graph.facebook.com/v27.0/123/published_posts?');
    expect(String(url)).not.toContain('private');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer private');
    remote.mockResolvedValueOnce(new Response('private', { status: 401 }));
    const failed = await run(facebook.GET, '?id=400');
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain('private');
  });
});

describe('Drive working formats', () => {
  it.each([
    ['issue.pdf', '%PDF-1.7\n%%EOF', 'application/pdf', 'drive-file'],
    ['audio.wav', 'RIFF____WAVEfmt ', 'audio/wav', 'drive-file'],
    ['clip.mp4', '____ftypisom____', 'video/mp4', 'drive-video'],
    ['layout.psd', '8BPS\x00\x01__________', 'image/vnd.adobe.photoshop', 'drive-file'],
  ])(
    'classifies %s by signature independently of the reported type',
    async (name, content, mime, kind) => {
      const file = new File([content], name, { type: 'application/octet-stream' });
      expect(await workingFile(file)).toMatchObject({ mime, kind });
    },
  );
});

describe('Drive recovery', () => {
  const folderUrl = 'https://drive.google.com/drive/folders/folder400';
  const document = 'https://docs.google.com/document/d/doc400/edit';
  const target = { id: 400, folder: folderUrl };
  const check = { type: 'check' };
  const replace = { type: 'replace', item: 'folder' };
  const nextFolder = { ...folder, id: 'replacement' };
  const root = { id: 'rootFolder', mimeType: folder.mimeType, trashed: false };
  const nextDoc = {
    id: 'replacement',
    mimeType: 'application/vnd.google-apps.document',
    trashed: false,
    parents: [folder.id],
    appProperties: { newsroomKey: 'doc-400' },
  };
  function replies(...responses: Response[]) {
    remote.mockResolvedValueOnce(Response.json({ access_token: 'access' }));
    for (const response of responses) remote.mockResolvedValueOnce(response);
  }
  function attachDoc() {
    fixture.sqlite.exec(`INSERT INTO newsroom_files(id,ticket_id,person_id,name,url,kind,at)
      VALUES(401,400,400,'Coverage','${document}','drive-document','2026-10-29')`);
  }
  const missing = () => new Response(null, { status: 404 });
  const trash = () => Response.json({ ...folder, trashed: true });
  it('checks without writing and rejects replacement after the original was restored', async () => {
    replies(trash());
    expect(await (await run(drive.POST, '', { ...target, action: check })).json()).toEqual({
      ok: true,
      issue: 'folder',
    });
    expect((await run(drive.POST, '', { ...target, action: replace })).status).toBe(409);
    expect(await (await run(drive.POST, '', { ...target, action: check })).json()).toEqual({
      ok: true,
      issue: null,
    });
    expect(
      remote.mock.calls.every(
        ([address, init]) => String(address).includes('oauth2') || !init?.method,
      ),
    ).toBe(true);
  });
  it('keeps outages, quota failures, stale links and denied access from creating replacements', async () => {
    expect((await run(drive.POST, '', { ...target, action: check }, staff)).status).toBe(403);
    expect(
      (await run(drive.POST, '', { ...target, folder: `${folderUrl}old`, action: replace })).status,
    ).toBe(409);
    fixture.sqlite.exec("UPDATE newsroom_tickets SET stage='published'");
    expect((await run(drive.POST, '', { ...target, action: replace })).status).toBe(409);
    expect(remote).not.toHaveBeenCalled();
    fixture.sqlite.exec("UPDATE newsroom_tickets SET stage='todo'");
    for (const status of [403, 429, 503]) {
      replies(new Response(null, { status }));
      expect((await run(drive.POST, '', { ...target, action: replace })).status).toBe(502);
    }
    replies(trash(), missing());
    expect((await run(drive.POST, '', { ...target, action: replace })).status).toBe(409);
    expect(
      remote.mock.calls.every(
        ([address, init]) => String(address).includes('oauth2') || !init?.method,
      ),
    ).toBe(true);
  });
  it('replaces a missing folder once and keeps files, assignments and ticket status', async () => {
    replies(
      missing(),
      Response.json(root),
      Response.json({ files: [] }),
      Response.json(nextFolder),
    );
    const restored = 'https://drive.google.com/drive/folders/replacement';
    expect(await (await run(drive.POST, '', { ...target, action: replace })).json()).toEqual({
      ok: true,
      issue: null,
      url: restored,
    });
    const data = await newsroomSnapshot(fixture.db, editor);
    expect(data.tickets[0]).toMatchObject({
      driveFolderUrl: restored,
      stage: 'ready',
      assignees: [],
      files: [{ id: 400 }],
    });
    expect((await run(drive.POST, '', { ...target, action: replace })).status).toBe(409);
    expect(remote).toHaveBeenCalledTimes(5);
  });
  it('checks a Doc separately and replaces its URL in place, without creating another folder', async () => {
    attachDoc();
    replies(Response.json(folder), missing());
    expect(
      await (await run(drive.POST, '', { ...target, document, action: check })).json(),
    ).toMatchObject({ issue: 'document' });
    replies(Response.json(folder), missing(), Response.json({ files: [] }), Response.json(nextDoc));
    const response = await run(drive.POST, '', {
      ...target,
      document,
      action: { type: 'replace', item: 'document' },
    });
    expect(await response.json()).toMatchObject({
      ok: true,
      url: 'https://docs.google.com/document/d/replacement/edit',
    });
    expect(fixture.sqlite.prepare('SELECT id,url FROM newsroom_files ORDER BY id').all()).toEqual([
      { id: 400, url: 'https://drive.google.com/file/d/photo400/view' },
      { id: 401, url: 'https://docs.google.com/document/d/replacement/edit' },
    ]);
  });
  it('only links accessible items of the right kind, parent and workspace ownership', async () => {
    const action = {
      type: 'link',
      item: 'folder',
      url: 'https://drive.google.com/drive/u/0/folders/replacement?usp=sharing',
    };
    for (const item of [
      { ...nextFolder, parents: ['outside'] },
      { ...nextFolder, appProperties: { newsroomKey: 'folder-401' } },
      { ...nextFolder, mimeType: nextDoc.mimeType },
    ]) {
      replies(trash(), Response.json(root), Response.json(item));
      expect((await run(drive.POST, '', { ...target, action })).status).toBe(422);
    }
    replies(trash(), Response.json(root));
    expect(
      (
        await run(drive.POST, '', {
          ...target,
          action: { ...action, url: 'https://example.com/drive/folders/replacement' },
        })
      ).status,
    ).toBe(422);
    replies(
      trash(),
      Response.json(root),
      Response.json({ ...nextFolder, appProperties: undefined }),
      Response.json(nextFolder),
    );
    expect(await (await run(drive.POST, '', { ...target, action })).json()).toMatchObject({
      url: 'https://drive.google.com/drive/folders/replacement',
    });
    expect(remote.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
  });
  it('recovers an event folder without rewriting its ticket links and releases the reservation', async () => {
    fixture.sqlite.exec(`INSERT INTO newsroom_project_events(id,project_id,name,drive_folder_url)
      VALUES (400,400,'Dance Dayo','${folderUrl}');UPDATE newsroom_tickets SET event_id=400;`);
    const action = { type: 'replace', item: 'event' };
    expect((await run(drive.POST, '', { ...target, projectId: 400, action }, staff)).status).toBe(
      403,
    );
    replies(
      trash(),
      Response.json(root),
      Response.json({ files: [] }),
      Response.json({ ...nextFolder, appProperties: { newsroomKey: 'event-400-400' } }),
    );
    const response = await run(drive.POST, '', { ...target, projectId: 400, action });
    expect(await response.json()).toMatchObject({
      ok: true,
      url: 'https://drive.google.com/drive/folders/replacement',
    });
    expect(
      fixture.sqlite.prepare('SELECT drive_pending_until FROM newsroom_project_events').get(),
    ).toEqual({ drive_pending_until: null });
    expect(fixture.sqlite.prepare('SELECT drive_folder_url FROM newsroom_tickets').get()).toEqual({
      drive_folder_url: folderUrl,
    });
  });
});
