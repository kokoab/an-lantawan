import { defineMiddleware } from 'astro:middleware';
import { canOpenAdmin, publicationAccount } from './core/newsroom-rules';
import { db } from './db/client';
import { validateSession } from './db/queries/auth';
import { adminRedirect } from './lib/admin-host';
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie } from './lib/auth-cookies';
import {
  edgeCacheOf,
  forBrowser,
  isCacheableResponse,
  PUBLIC_CACHE_CONTROL,
  publicCacheKey,
} from './lib/public-cache';
import { FALLBACK_CSP, SECURITY_HEADERS } from './lib/security-headers';

/** Admin pages anyone may open: sign-in, registration and access denial. */
const PUBLIC_ADMIN_PATHS = new Set(['/admin/register', '/admin/signin', '/admin/denied']);
/** Only the publication account may optionally attribute legacy work to a masthead name. */
const PICK_PERSON_PATH = '/admin/who';

const isAdminPage = (path: string) => path === '/admin' || path.startsWith('/admin/');
const isAdminApi = (path: string) => path.startsWith('/api/admin/');

/** Set once per build by astro.config.mjs. Without it nothing is cached rather than risk old pages. */
declare const __BUILD_ID__: string | undefined;
const buildId = () => (typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : '');

export const onRequest = defineMiddleware(async (context, next) => {
  const { cookies, url, locals } = context;
  let path: string;
  try {
    path =
      decodeURIComponent(url.pathname)
        .replace(/\/{2,}/g, '/')
        .replace(/\/+$/, '') || '/';
  } catch {
    return new Response('Bad address.', { status: 400 });
  }
  const destination = adminRedirect(url, path, context.request.method);
  if (destination) return context.redirect(destination, 302);
  locals.editor = null;

  const token = cookies.get(SESSION_COOKIE)?.value;

  // Anonymous visitors get a page kept for a minute, without a single database query.
  const edge = edgeCacheOf(globalThis, import.meta.env.DEV);
  const key = edge ? publicCacheKey(context.request, Boolean(token), buildId()) : null;
  if (edge && key) {
    const kept = await edge.match(key).catch(() => undefined);
    if (kept) return forBrowser(kept);
  }

  if (token) {
    const session = await validateSession(db, token);
    if (session) {
      locals.editor = session.editor;
      if (session.extended) setSessionCookie(cookies, token, session.expiresAt, session.remember);
    } else {
      clearSessionCookie(cookies);
    }
  }

  // Default deny: every admin page and admin API needs a signed-in editor.
  if (!locals.editor) {
    if (isAdminApi(path)) {
      return Response.json({ ok: false, error: 'signed_out' }, { status: 401 });
    }
    if (isAdminPage(path) && !PUBLIC_ADMIN_PATHS.has(path)) {
      const nextPath = encodeURIComponent(`${url.pathname}${url.search}`);
      return context.redirect(`/admin/signin?next=${nextPath}`, 303);
    }
  }

  // Admin API writes come only from admin pages on this site (JSON posts skip Astro's form check).
  if (
    isAdminApi(path) &&
    context.request.method !== 'GET' &&
    context.request.headers.get('Origin') !== url.origin
  ) {
    return Response.json({ ok: false, error: 'origin' }, { status: 403 });
  }

  if (locals.editor && (isAdminPage(path) || isAdminApi(path))) {
    if (path === PICK_PERSON_PATH && locals.editor.email !== publicationAccount)
      return context.redirect('/admin', 303);
    const expectedEditor = context.request.headers.get('X-Newsroom-Editor');
    if (isAdminApi(path) && expectedEditor && expectedEditor !== String(locals.editor.id)) {
      return Response.json(
        {
          ok: false,
          message:
            'The signed-in account changed in another tab. Switch back to the original account and retry. Your changes have not been saved.',
        },
        { status: 409 },
      );
    }
    if (
      !canOpenAdmin(path, context.request.method, locals.editor.permissions, locals.editor.roleId)
    ) {
      const message = 'Your role cannot open this area.';
      return isAdminApi(path)
        ? Response.json({ ok: false, error: 'forbidden', message }, { status: 403 })
        : new Response(message, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    }
  }

  const response = await next();
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  // Pages get their policy from Astro (in production builds); everything else gets the strict one.
  const isPage = headers.get('Content-Type')?.startsWith('text/html');
  if (!isPage && !headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', FALLBACK_CSP);
  }
  if (isAdminPage(path) || isAdminApi(path) || path.startsWith('/auth/')) {
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  const finished = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  if (edge && key && isCacheableResponse(finished)) {
    if (!finished.headers.has('Cache-Control')) {
      finished.headers.set('Cache-Control', PUBLIC_CACHE_CONTROL);
    }
    const keep = edge.put(key, finished.clone()).catch(() => undefined);
    const { cfContext } = locals as { cfContext?: { waitUntil(work: Promise<unknown>): void } };
    if (cfContext) cfContext.waitUntil(keep);
    else await keep;
  }
  return forBrowser(finished);
});
