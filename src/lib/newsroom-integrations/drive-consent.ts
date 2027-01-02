import { decodeIdToken, Google, generateCodeVerifier, generateState } from 'arctic';
import type { AstroCookies } from 'astro';
import { z } from 'zod';
import { checkIdToken } from '../../core/auth/google';
import { NewsroomError, publicationAccount } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import { canStore, driveClient, managed, saveGrant } from './connections';
import { external, readService } from './http';

const cookie = '__Host-al_drive_consent';
const options = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;
const grantScope = 'https://www.googleapis.com/auth/drive.file';
const problem = 'Drive access failed. Check the Google client, consent screen and Drive API.';
const folderMime = 'application/vnd.google-apps.folder';
const folder = z.object({
  id: z.string().regex(/^[\w-]{1,200}$/),
  capabilities: z.object({ canAddChildren: z.literal(true) }),
});
const files = 'https://www.googleapis.com/drive/v3/files';
const fields = 'id,capabilities(canAddChildren)';
function oauth(origin: string) {
  const { id, secret } = driveClient();
  if (!canStore() || managed('drive') || !id || !secret) throw new NewsroomError(problem, 503);
  return { id, client: new Google(id, secret, `${origin}/admin/connections`) };
}
export function beginDrive(origin: string, cookies: AstroCookies, editorId: number) {
  const { client } = oauth(origin);
  const state = generateState();
  const verifier = generateCodeVerifier();
  cookies.set(cookie, JSON.stringify({ editorId, state, verifier }), { ...options, maxAge: 600 });
  const url = client.createAuthorizationURL(state, verifier, ['openid', 'email', grantScope]);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent select_account');
  url.searchParams.set('login_hint', publicationAccount);
  return url.href;
}

// Reuse the app-created restricted root on a reconnect. Never select a folder by name.
export async function publicationRoot(accessToken: string) {
  const headers = { authorization: 'Bearer ' + accessToken };
  const query = new URLSearchParams({
    q: `'me' in owners and trashed=false and mimeType='${folderMime}' and appProperties has { key='anLantawanNewsroom' and value='root' }`,
    fields: `nextPageToken,incompleteSearch,files(${fields})`,
    pageSize: '2',
  });
  const found = await readService(
    await external(files + '?' + query, problem, { headers }),
    z.object({
      nextPageToken: z.string().optional(),
      incompleteSearch: z.boolean().optional(),
      files: z.array(folder),
    }),
    problem,
  );
  if (found.nextPageToken || found.incompleteSearch || found.files.length > 1)
    throw new NewsroomError('Review duplicate newsroom folders in Drive before reconnecting.', 409);
  if (found.files.length) return found.files[0].id;
  const result = await external(files + '?fields=' + fields, problem, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'An Lantawan Newsroom',
      mimeType: folderMime,
      appProperties: { anLantawanNewsroom: 'root' },
    }),
  });
  return (await readService(result, folder, problem)).id;
}
export async function finishDrive(db: Db, url: URL, cookies: AstroCookies, editorId: number) {
  const saved = cookies.get(cookie);
  cookies.delete(cookie, options);
  const state = z
    .object({
      editorId: z.literal(editorId),
      state: z.string().min(16),
      verifier: z.string().min(32),
    })
    .safeParse(saved?.json());
  const code = url.searchParams.get('code');
  if (!state.success || !code || state.data.state !== url.searchParams.get('state'))
    throw new NewsroomError('Start the Drive connection again.', 403);
  const { id, client } = oauth(url.origin);
  const tokens = await client.validateAuthorizationCode(code, state.data.verifier);
  const claims = checkIdToken(decodeIdToken(tokens.idToken()), id, new Date());
  if (!claims.ok || claims.email !== publicationAccount)
    throw new NewsroomError('Choose the publication Google account.', 403);
  if (!tokens.hasRefreshToken() || !tokens.hasScopes() || !tokens.scopes().includes(grantScope))
    throw new NewsroomError(problem, 403);
  const root = await publicationRoot(tokens.accessToken());
  await saveGrant(db, editorId, 'drive', { client: id, root, refresh: tokens.refreshToken() });
}
