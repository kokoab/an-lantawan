import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { NewsroomError } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import { newsroomConnections as connections } from '../../db/schema';
import { external, readService, secret } from './http';

type Provider = typeof connections.$inferSelect.provider;
type Settings = Record<string, string | undefined>;
const settings = env as unknown as Settings;
const encoder = new TextEncoder();
const pageId = z.string().regex(/^[1-9]\d{0,29}$/);
const page = z.object({ id: pageId, name: z.string().min(1), token: secret });
const drive = z.object({
  root: z.string().regex(/^[\w-]{1,200}$/),
  refresh: secret,
  client: secret,
});
export const demoMode = () => settings.NEWSROOM_LOCAL_IMAGES === '1';
export const canStore = () =>
  !demoMode() && /^[\da-f]{64}$/i.test(settings.NEWSROOM_CONNECTION_KEY ?? '');
export const driveClient = () => ({
  id: settings.DRIVE_CLIENT_ID || settings.GOOGLE_CLIENT_ID,
  secret: settings.DRIVE_CLIENT_ID ? settings.DRIVE_CLIENT_SECRET : settings.GOOGLE_CLIENT_SECRET,
});
export const managed = (provider: Provider) =>
  !!(provider === 'drive' ? settings.DRIVE_REFRESH_TOKEN : settings.FACEBOOK_PAGE_ACCESS_TOKEN);
const keyError = () => new NewsroomError('Check the connection key in the Worker secrets.', 503);
async function key() {
  if (!canStore()) throw keyError();
  const pairs = settings.NEWSROOM_CONNECTION_KEY?.match(/../g) ?? [];
  return crypto.subtle.importKey(
    'raw',
    Uint8Array.from(pairs, (x) => parseInt(x, 16)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function saveGrant(db: Db, editorId: number, provider: Provider, input: unknown) {
  if (managed(provider)) throw new NewsroomError('This connection is managed by the server.', 409);
  const data = (provider === 'drive' ? drive : page).parse(input);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(provider) },
    await key(),
    encoder.encode(JSON.stringify(data)),
  );
  const grant = btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
  const values = { grant, connectedBy: editorId, updatedAt: new Date() };
  await db
    .insert(connections)
    .values({ provider, ...values })
    .onConflictDoUpdate({ target: connections.provider, set: values });
}
export async function disconnect(db: Db, provider: Provider) {
  if (demoMode() || managed(provider))
    throw new NewsroomError('This connection can’t be changed here.', 403);
  await db.delete(connections).where(eq(connections.provider, provider));
}
async function stored<T>(db: Db, provider: Provider, schema: z.ZodType<T>): Promise<T | undefined> {
  if (demoMode() || managed(provider) || !canStore()) return;
  const [row] = await db
    .select({ grant: connections.grant })
    .from(connections)
    .where(eq(connections.provider, provider))
    .limit(1);
  if (!row) return;
  try {
    const bytes = Uint8Array.from(atob(row.grant), (s) => s.charCodeAt(0));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(provider) },
      await key(),
      bytes.slice(12),
    );
    return schema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
  } catch {
    throw keyError();
  }
}
export async function facebookCredentials(db: Db): Promise<Settings> {
  if (demoMode()) return {};
  const saved = await stored(db, 'facebook', page);
  return {
    FACEBOOK_PAGE_ID: saved?.id ?? settings.FACEBOOK_PAGE_ID,
    FACEBOOK_PAGE_ACCESS_TOKEN: saved?.token ?? settings.FACEBOOK_PAGE_ACCESS_TOKEN,
    FACEBOOK_GRAPH_VERSION: settings.FACEBOOK_GRAPH_VERSION || 'v27.0',
  };
}
export async function driveCredentials(db: Db): Promise<Settings> {
  if (demoMode()) return {};
  const saved = await stored(db, 'drive', drive);
  const client = driveClient();
  if (saved && saved.client !== client.id)
    throw new NewsroomError('Reconnect the publication Drive with this Google client.', 503);
  return {
    DRIVE_CLIENT_ID: client.id,
    DRIVE_CLIENT_SECRET: client.secret,
    DRIVE_FOLDER_ID: saved?.root ?? settings.DRIVE_FOLDER_ID,
    DRIVE_REFRESH_TOKEN: saved?.refresh ?? settings.DRIVE_REFRESH_TOKEN,
  };
}
export async function verifyPage(id: string, token: string) {
  const version = settings.FACEBOOK_GRAPH_VERSION || 'v27.0';
  const problem = 'Check the Page ID, Page access token and permission to read posts.';
  if (
    !pageId.safeParse(id).success ||
    !/^[\w.-]{8,5000}$/.test(token) ||
    !/^v\d{1,3}\.\d{1,2}$/.test(version)
  )
    throw new NewsroomError(problem);
  const base = `https://graph.facebook.com/${version}/`;
  const headers = { authorization: `Bearer ${token}` };
  const response = await external(base + 'me?fields=id,name,category', problem, { headers });
  const profile = await readService(
    response,
    z.object({ id: z.literal(id), name: z.string().min(1), category: z.string() }),
    problem,
  );
  const posts = await external(`${base}${id}/published_posts?fields=id&limit=1`, problem, {
    headers,
  });
  await readService(posts, z.object({ data: z.array(z.unknown()) }), problem);
  return profile.name;
}
