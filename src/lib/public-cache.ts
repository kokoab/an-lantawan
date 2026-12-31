/**
 * When a page may be kept in the edge cache, so most visits skip the database.
 *
 * Editors always see the live site, so a story they just published shows at once;
 * everyone else sees it within a minute.
 */

/** New stories and results reach visitors within this long. */
const MAX_AGE_SECONDS = 60;
export const PUBLIC_CACHE_CONTROL = `public, max-age=0, s-maxage=${MAX_AGE_SECONDS}`;

/**
 * A Cache API hit can carry the zone's browser TTL even when we stored max-age=0.
 * Check for the latest build on every navigation, keeping the edge copy separate.
 */
export function forBrowser(response: Response): Response {
  if (!response.headers.get('Content-Type')?.startsWith('text/html')) return response;
  if (/\bno-store\b/i.test(response.headers.get('Cache-Control') ?? '')) return response;
  const page = new Response(response.body, response);
  page.headers.set('Cache-Control', 'private, no-cache, max-age=0, must-revalidate');
  return page;
}

/** Paths that are private, change on every visit or take input, so are never kept. */
const NEVER_CACHED = ['/admin', '/api', '/auth', '/media', '/sumat', '/search'];

/**
 * Every option a public page reads from its address (paging, filters, a school year, a
 * medal list, a day). A page's HTML can differ by these, so they stay in the key.
 */
const PAGE_OPTIONS = new Set(['page', 'show', 'board', 'category', 'medals', 'tribu', 'day']);

/** Click and campaign tags added by links shared elsewhere. No page reads them. */
const TRACKING_OPTIONS = new Set([
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'dclid',
  'msclkid',
  'twclid',
  'ttclid',
  'yclid',
  'igshid',
  'igsh',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
]);
const isTracking = (name: string) => {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_OPTIONS.has(lower);
};

const pathOf = (url: URL) => url.pathname.replace(/\/+$/, '') || '/';

/** The edge cache, where there is one: not in development, and not on every hostname. */
export function edgeCacheOf(scope: object, isDevelopment: boolean): Cache | undefined {
  if (isDevelopment) return undefined;
  return (scope as { caches?: { default?: Cache } }).caches?.default;
}

/**
 * The edge cache entry for a request, or null when the request must be rendered fresh.
 *
 * Entries belong to one build: a page names that build's scripts, so after a deploy the
 * old build's pages must never be served. No build id means no entry.
 *
 * Only anonymous visitors' plain GETs of public pages are kept. Tracking tags are left out
 * of the key, so every shared link to a page uses one entry. Any other option that is not
 * known to be read by a public page (a preview flag, an email, a token, free text) means
 * no key at all, so it can never end up in a shared entry.
 */
export function publicCacheKey(
  request: Request,
  hasSession: boolean,
  build: string,
): Request | null {
  if (!build || request.method !== 'GET' || hasSession || request.headers.has('Authorization')) {
    return null;
  }
  const url = new URL(request.url);
  const path = pathOf(url);
  if (NEVER_CACHED.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return null;

  const options: Array<[string, string]> = [];
  for (const [name, value] of url.searchParams) {
    if (isTracking(name)) continue;
    // An empty search box sends `q=`, which shows the same page as no `q`.
    if (name === 'q' && value.trim() === '') continue;
    if (!PAGE_OPTIONS.has(name)) return null;
    options.push([name, value]);
  }
  options.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = new URLSearchParams(options).toString();
  return new Request(
    `${url.origin}/__build/${encodeURIComponent(build)}${path}${query ? `?${query}` : ''}`,
  );
}

/**
 * A finished page worth keeping: a successful HTML page that sets no cookie and has not
 * said it is private. A page that set its own Cache-Control keeps it.
 */
export function isCacheableResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  if (!response.headers.get('Content-Type')?.startsWith('text/html')) return false;
  if (response.headers.has('Set-Cookie')) return false;
  return !/\b(private|no-store|no-cache)\b/i.test(response.headers.get('Cache-Control') ?? '');
}
