import type { APIContext } from 'astro';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as callback } from '../pages/auth/callback';
import { GET as begin } from '../pages/auth/google';
import { OAUTH_STATE_COOKIE, registrationLink, SESSION_COOKIE } from './auth-cookies';

const mocks = vi.hoisted(() => ({
  submit: vi.fn(),
  lookup: vi.fn(),
  claims: vi.fn(),
  create: vi.fn(),
}));
vi.mock('cloudflare:workers', () => ({ env: {} }));
vi.mock('../db/client', () => ({ db: {} }));
vi.mock('../db/queries/registration', () => ({ requestAccess: mocks.submit }));
vi.mock('../db/queries/auth', () => ({
  findActiveEditor: mocks.lookup,
  createSession: mocks.create,
}));
vi.mock('../db/queries/activity', () => ({ logActivity: vi.fn() }));
vi.mock('./rate-limit', () => ({ underLimit: async () => true }));
vi.mock('arctic', () => ({
  generateState: () => 'random',
  generateCodeVerifier: () => 'verifier',
  decodeIdToken: mocks.claims,
}));
vi.mock('./google', () => ({
  googleClient: () => ({
    clientId: 'test',
    google: {
      createAuthorizationURL: () => new URL('https://accounts.example.test'),
      validateAuthorizationCode: async () => ({ idToken: () => 'fake' }),
    },
  }),
}));

const jar = new Map<string, string>();
function context(path: string) {
  const url = new URL(path, 'https://example.test');
  return {
    url,
    request: new Request(url),
    redirect: (location: string) => new Response(null, { status: 303, headers: { location } }),
    cookies: {
      get: (key: string) => ({ value: jar.get(key) }),
      set: (key: string, value: string) => jar.set(key, value),
      delete: (key: string) => jar.delete(key),
    },
  } as unknown as APIContext;
}
async function finish(state = jar.get(OAUTH_STATE_COOKIE)) {
  const response = await callback(context(`/auth/callback?code=fake&state=${state}`));
  return response.headers.get('location');
}
const profile = { name: 'Test Writer', email: 'writer@example.test' };
beforeEach(() => {
  vi.resetAllMocks();
  jar.clear();
  mocks.claims.mockReturnValue({
    ...profile,
    email_verified: true,
    iss: 'accounts.google.com',
    aud: 'test',
    exp: Date.now() / 1000 + 300,
  });
  mocks.submit.mockResolvedValue('pending');
});

describe('Google registration intent', () => {
  it('never requests access through normal sign-in, even with a registration return URL', async () => {
    await begin(context('/auth/google?next=/admin/register'));
    expect(await finish()).toBe('/admin/denied');
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });
  it('requires a fresh explicit link and matching state, then creates only a request', async () => {
    const href = registrationLink(context('/admin/register').cookies);
    expect((await begin(context('/auth/google?request=forged'))).headers.get('location')).toBe(
      '/admin/register?error=expired',
    );
    await begin(context(href));
    expect(await finish('unrelated')).toBe('/admin/register?error=expired');
    expect(mocks.submit).not.toHaveBeenCalled();
    expect((await begin(context(href))).headers.get('location')).toBe(
      '/admin/register?error=expired',
    );
    await begin(context(registrationLink(context('/admin/register').cookies)));
    expect(await finish()).toBe('/admin/register?status=pending');
    expect(mocks.submit).toHaveBeenCalledWith({}, profile);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });
  it('does not register unverified claims or already active editors', async () => {
    mocks.claims.mockReturnValueOnce({ ...mocks.claims(), email_verified: false });
    await begin(context(registrationLink(context('/admin/register').cookies)));
    expect(await finish()).toBe('/admin/register?error=google');
    mocks.lookup.mockResolvedValue({ id: 301, ...profile });
    await begin(context(registrationLink(context('/admin/register').cookies)));
    expect(await finish()).toBe('/admin/register?status=active');
    expect(mocks.submit).not.toHaveBeenCalled();
    mocks.create.mockResolvedValue({ token: 'session', expiresAt: new Date() });
    await begin(context('/auth/google?next=/admin/stories'));
    expect(await finish()).toBe('/admin/stories');
    expect(jar.get(SESSION_COOKIE)).toBe('session');
  });
});
