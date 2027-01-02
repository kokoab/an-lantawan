import type { AstroCookies } from 'astro';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { publicationAccount } from '../../core/newsroom-rules';
import { testDb } from '../../db/test-db';
import {
  canStore,
  disconnect,
  driveCredentials,
  facebookCredentials,
  saveGrant,
  verifyPage,
} from './connections';
import { beginDrive, finishDrive, publicationRoot } from './drive-consent';

const env = vi.hoisted(() => ({}) as Record<string, string>);
vi.mock('cloudflare:workers', () => ({ env }));
const remote = vi.fn<typeof fetch>();
let fixture: ReturnType<typeof testDb>;
const facebook = { id: '123', name: 'Local Page', token: 'secret-token' };
const drive = { client: 'client', refresh: 'private-refresh', root: 'folder' };
const folder = { id: 'root', capabilities: { canAddChildren: true } };
beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, {
    NEWSROOM_CONNECTION_KEY: '1a'.repeat(32),
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret',
  });
  fixture = testDb();
  fixture.sqlite.exec(
    "INSERT INTO editors(id,email,name,role_id) VALUES(401,'owner@example.test','Owner',1)",
  );
  vi.stubGlobal('fetch', remote.mockReset());
});
afterEach(() => {
  fixture.sqlite.close();
  vi.unstubAllGlobals();
});
const stored = () =>
  fixture.sqlite.prepare('SELECT grant FROM newsroom_connections ORDER BY provider').all();
it('stores sealed grants independently and uses fresh randomness when reconnecting', async () => {
  const { db } = fixture;
  await saveGrant(db, 401, 'drive', drive);
  await saveGrant(db, 401, 'facebook', facebook);
  const first = stored();
  expect(first).toHaveLength(2);
  expect(JSON.stringify(first)).not.toContain(drive.refresh);
  expect(JSON.stringify(first)).not.toContain(facebook.token);
  await saveGrant(db, 401, 'facebook', facebook);
  expect(stored()[1]).not.toEqual(first[1]);
  expect((await facebookCredentials(db)).FACEBOOK_PAGE_ACCESS_TOKEN).toBe(facebook.token);
  expect((await driveCredentials(db)).DRIVE_REFRESH_TOKEN).toBe(drive.refresh);
  await disconnect(db, 'drive');
  expect((await driveCredentials(db)).DRIVE_REFRESH_TOKEN).toBeUndefined();
  expect(stored()).toHaveLength(1);
  env.NEWSROOM_CONNECTION_KEY = 'ff'.repeat(32);
  await expect(facebookCredentials(db)).rejects.toThrow(/connection key/);
});
it('keeps server-managed credentials intact and ignores every provider in the demo', async () => {
  const { db } = fixture;
  env.DRIVE_REFRESH_TOKEN = 'server';
  env.FACEBOOK_PAGE_ACCESS_TOKEN = 'server';
  expect((await driveCredentials(db)).DRIVE_REFRESH_TOKEN).toBe('server');
  await expect(saveGrant(db, 401, 'drive', drive)).rejects.toThrow(/managed/);
  await expect(disconnect(db, 'facebook')).rejects.toThrow();
  env.NEWSROOM_LOCAL_IMAGES = '1';
  expect(canStore()).toBe(false);
  expect(await driveCredentials(db)).toEqual({});
  expect(await facebookCredentials(db)).toEqual({});
});
it('rejects a changed Google OAuth client', async () => {
  await saveGrant(fixture.db, 401, 'drive', drive);
  env.GOOGLE_CLIENT_ID = 'other';
  await expect(driveCredentials(fixture.db)).rejects.toThrow(/Reconnect/);
});
it('checks the Page and read access without sending a post or exposing a token in a URL', async () => {
  const profile = { id: '123', name: 'Example', category: 'Media' };
  remote
    .mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json({ data: [] }));
  expect(await verifyPage('123', facebook.token)).toBe('Example');
  for (const [url, init] of remote.mock.calls) {
    expect(String(url)).not.toContain(facebook.token);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + facebook.token);
  }
  remote.mockResolvedValueOnce(Response.json(profile));
  await expect(verifyPage('456', facebook.token)).rejects.toThrow(/Page ID/);
  remote
    .mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(verifyPage('123', facebook.token)).rejects.toThrow(/permission/);
});
it('creates one tagged Drive root without sharing it, reuses it and rejects duplicates', async () => {
  remote
    .mockResolvedValueOnce(Response.json({ files: [] }))
    .mockResolvedValueOnce(Response.json(folder));
  expect(await publicationRoot('access')).toBe(folder.id);
  expect(JSON.parse(String(remote.mock.calls[1][1]?.body))).toEqual({
    name: 'An Lantawan Newsroom',
    mimeType: 'application/vnd.google-apps.folder',
    appProperties: { anLantawanNewsroom: 'root' },
  });
  remote.mockResolvedValueOnce(Response.json({ files: [folder] }));
  expect(await publicationRoot('access')).toBe(folder.id);
  remote.mockResolvedValueOnce(Response.json({ files: [folder, folder] }));
  await expect(publicationRoot('access')).rejects.toThrow(/duplicate/);
  expect(remote).toHaveBeenCalledTimes(4);
});
function consent() {
  let saved: string | undefined;
  const cookies = {
    set: (_: string, s: string) => {
      saved = s;
    },
    get: () => {
      const value = saved;
      return value ? { json: () => JSON.parse(value) } : undefined;
    },
    delete: () => {
      saved = undefined;
    },
  } as unknown as AstroCookies;
  const auth = new URL(beginDrive('https://example.test', cookies, 401));
  expect(auth.searchParams.get('access_type')).toBe('offline');
  expect(auth.searchParams.get('scope')).toContain('auth/drive.file');
  const callback = new URL('https://example.test/admin/connections?code=test');
  callback.searchParams.set('state', auth.searchParams.get('state') ?? '');
  return { cookies, callback };
}
it('binds offline Drive consent to one editor and consumes the state cookie', async () => {
  const { cookies, callback } = consent();
  for (const editor of [402, 401])
    await expect(finishDrive(fixture.db, callback, cookies, editor)).rejects.toThrow(/Start/);
  expect(remote).not.toHaveBeenCalled();
});
function googleReply(email: string) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = {
    iss: 'https://accounts.google.com',
    aud: 'client',
    exp: Math.floor(Date.now() / 1000) + 600,
    email_verified: true,
    email,
  };
  return Response.json({
    id_token: [encode({ alg: 'RS256' }), encode(claims), 'YWJj'].join('.'),
    scope: 'openid email https://www.googleapis.com/auth/drive.file',
    access_token: 'test-access',
    refresh_token: drive.refresh,
    token_type: 'Bearer',
    expires_in: 3600,
  });
}
it('checks publication identity before touching Drive or saving a grant', async () => {
  const { callback, cookies } = consent();
  remote.mockResolvedValueOnce(googleReply('staff@example.test'));
  await expect(finishDrive(fixture.db, callback, cookies, 401)).rejects.toThrow(
    /publication Google account/,
  );
  expect(remote).toHaveBeenCalledTimes(1);
  expect(stored()).toHaveLength(0);
});
it('saves the publication offline grant only after checking the folder', async () => {
  const { callback, cookies } = consent();
  remote
    .mockResolvedValueOnce(googleReply(publicationAccount))
    .mockResolvedValueOnce(Response.json({ files: [folder] }));
  await finishDrive(fixture.db, callback, cookies, 401);
  expect(await driveCredentials(fixture.db)).toMatchObject({
    DRIVE_FOLDER_ID: folder.id,
    DRIVE_REFRESH_TOKEN: drive.refresh,
  });
  await expect(finishDrive(fixture.db, callback, cookies, 401)).rejects.toThrow(/Start/);
  expect(remote).toHaveBeenCalledTimes(2);
});
