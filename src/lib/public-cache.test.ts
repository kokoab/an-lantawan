import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  edgeCacheOf,
  forBrowser,
  isCacheableResponse,
  PUBLIC_CACHE_CONTROL,
  publicCacheKey,
} from './public-cache';

const get = (path: string, init?: RequestInit) => new Request(`https://example.test${path}`, init);
const BUILD = 'b1';
const kept = (path: string, init?: RequestInit) => publicCacheKey(get(path, init), false, BUILD);
const keyOf = (path: string) => kept(path)?.url;
const PREFIX = `https://example.test/__build/${BUILD}`;
const html = (init: ResponseInit = {}) =>
  new Response('<p>hi</p>', {
    ...init,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...init.headers },
  });

describe('which requests have an edge cache entry', () => {
  it('keeps each reader page’s preload links and catalogue pagination separate', () => {
    const shared = keyOf('/print/newsletter?page=7');
    expect(shared).toBe(`${PREFIX}/print/newsletter?page=7`);
    expect(shared).not.toBe(keyOf('/print/newsletter'));
    expect(shared).not.toBe(keyOf('/print/newsletter?page=2'));
    expect(shared).toBe(keyOf('/print/newsletter?utm_source=fb&page=7'));
    expect(keyOf('/print?page=2')).not.toBe(keyOf('/print'));
  });

  it.each([
    '/',
    '/stories',
    '/stories?page=2',
    '/news',
    '/news/a-story',
    '/features/sci-tech',
    '/explainers?page=3',
    '/letters?show=anonymous&page=2',
    '/people/some-writer',
    '/sportsfest/2026',
    '/print/an-issue',
    '/about',
  ])('keeps %s', (path) => {
    expect(kept(path)).not.toBeNull();
  });

  it.each([
    '/admin',
    '/admin/stories/1',
    '/api/sumat',
    '/api/admin/stories',
    '/auth/callback',
    '/media/uploads/photo.jpg',
    '/sumat',
    '/sumat/',
    '/search',
    '/search?q=library',
  ])('never keeps %s', (path) => {
    expect(kept(path)).toBeNull();
  });

  it('does not mistake a section that starts like a private path for one', () => {
    expect(kept('/administration-news')).not.toBeNull();
    expect(kept('/apiary')).not.toBeNull();
  });

  it('never keeps a page for a signed-in editor', () => {
    expect(publicCacheKey(get('/'), true, BUILD)).toBeNull();
    expect(publicCacheKey(get('/news/a-story'), true, BUILD)).toBeNull();
  });

  it('only keeps plain GET requests', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect(kept('/', { method })).toBeNull();
    }
  });

  it('never keeps a request that carries credentials', () => {
    expect(kept('/', { headers: { Authorization: 'Bearer x' } })).toBeNull();
  });
});

describe('the cache entry for a page', () => {
  it('is the same however the address is written', () => {
    expect(keyOf('/letters?page=2&show=signed')).toBe(keyOf('/letters?show=signed&page=2'));
    expect(keyOf('/stories/')).toBe(keyOf('/stories'));
    expect(keyOf('/')).toBe(`${PREFIX}/`);
    expect(keyOf('/stories?page=2')).not.toBe(keyOf('/stories?page=3'));
  });

  it('keeps every option a public page reads, so each view has its own entry', () => {
    const options = ['page=2', 'show=signed', 'board=2025-2026', 'category=3', 'medals=all'];
    for (const option of [...options, 'tribu=red', 'day=2026-02-10']) {
      expect(keyOf(`/stories?${option}`)).toBe(`${PREFIX}/stories?${option}`);
    }
  });

  it('leaves tracking tags out, so every shared link to a page uses one entry', () => {
    expect(keyOf('/stories?fbclid=abc')).toBe(keyOf('/stories'));
    expect(keyOf('/stories?page=2&fbclid=abc&utm_source=fb&UTM_Campaign=x')).toBe(
      keyOf('/stories?page=2'),
    );
    expect(keyOf('/news/a-story?gclid=1&igshid=2&mc_cid=3&_ga=4')).toBe(keyOf('/news/a-story'));
    expect(keyOf('/?utm_medium=social')).toBe(`${PREFIX}/`);
  });

  it('leaves an empty search box out and keeps nothing someone typed', () => {
    expect(keyOf('/sportsfest/2026/events?q=&show=final')).toBe(
      keyOf('/sportsfest/2026/events?show=final'),
    );
    expect(keyOf('/sportsfest/2026/events?q=%20%20')).toBe(keyOf('/sportsfest/2026/events'));
    expect(kept('/sportsfest/2026/events?q=relay')).toBeNull();
  });

  it('is never built when an option is not known to be harmless', () => {
    for (const path of [
      '/?preview=1',
      '/news/a-story?preview=draft',
      '/stories?token=abc',
      '/stories?email=reader%40example.com',
      '/stories?name=Ana&page=2',
      '/letters?code=1&state=2',
      '/stories?page=2&x=1',
      '/stories?fbclid=abc&id=7',
      '/?q=1',
    ]) {
      expect(kept(path), path).toBeNull();
    }
  });

  it('never carries tracking or personal values into the entry', () => {
    const key = keyOf('/stories?page=2&fbclid=secret&utm_source=mail') ?? '';
    expect(key).not.toMatch(/secret|fbclid|utm_|mail/);
  });
});

describe('pages from an older build', () => {
  const keyFor = (build: string, path = '/stories?page=2') =>
    publicCacheKey(get(path), false, build)?.url;

  it('are never found after a new build, because each build has its own entries', () => {
    expect(keyFor('build-a')).toBe(keyFor('build-a'));
    expect(keyFor('build-a')).not.toBe(keyFor('build-b'));
    expect(keyFor('build-a', '/')).not.toBe(keyFor('build-b', '/'));
    const reader = '/print/urugyas-2025?page=4';
    expect(keyFor('build-a', reader)).not.toBe(keyFor('build-b', reader));
  });

  it('are kept apart from every real address, so a build id cannot be read as a page', () => {
    expect(keyFor('build-a', '/')?.startsWith('https://example.test/__build/build-a/')).toBe(true);
    expect(keyFor('a/../b')?.startsWith('https://example.test/__build/a%2F..%2Fb/')).toBe(true);
    expect(keyFor('a/../b')).not.toContain('/../');
  });

  it('are not kept at all when the build has no id', () => {
    expect(keyFor('')).toBeUndefined();
  });
});

describe('the response sent to the browser', () => {
  it.each([PUBLIC_CACHE_CONTROL, 'public, max-age=14400, s-maxage=60'])(
    'requires revalidation without changing the edge policy %s',
    async (policy) => {
      const page = html({
        headers: { 'Cache-Control': policy, 'Content-Security-Policy': "default-src 'self'" },
      });
      const browser = forBrowser(page);
      expect(browser.headers.get('Cache-Control')).toBe(
        'private, no-cache, max-age=0, must-revalidate',
      );
      expect(page.headers.get('Cache-Control')).toBe(policy);
      expect(browser.headers.get('Content-Security-Policy')).toBe("default-src 'self'");
      expect(await browser.text()).toBe('<p>hi</p>');
    },
  );

  it('also revalidates HTML that bypasses the edge cache', () => {
    expect(forBrowser(html()).headers.get('Cache-Control')).toContain('no-cache');
  });

  it('preserves no-store pages and media cache policies', () => {
    const admin = html({ headers: { 'Cache-Control': 'no-store' } });
    const media = new Response(null, {
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
    expect(forBrowser(admin)).toBe(admin);
    expect(forBrowser(media)).toBe(media);
  });
});

describe('the edge cache', () => {
  const scope = { caches: { default: {} as Cache } };

  it('is used on the live site', () => {
    expect(edgeCacheOf(scope, false)).toBe(scope.caches.default);
  });

  it('is skipped in development, where a page must show the code just saved', () => {
    expect(edgeCacheOf(scope, true)).toBeUndefined();
  });

  it('is skipped where the host has none', () => {
    expect(edgeCacheOf({}, false)).toBeUndefined();
    expect(edgeCacheOf({ caches: {} }, false)).toBeUndefined();
  });
});

describe('the build id', () => {
  // The config only needs its own code run. Astro and the two integrations are heavy to
  // load and have no part in the build id, so each is replaced by a stand-in.
  const CONFIG = join(__dirname, '../../astro.config.mjs');
  const load = async () => {
    vi.resetModules();
    vi.doMock('astro/config', () => ({ defineConfig: (config: object) => config }));
    vi.doMock('@astrojs/cloudflare', () => ({ default: () => ({}) }));
    vi.doMock('@astrojs/svelte', () => ({ default: () => ({}) }));
    const config = (await import(/* @vite-ignore */ CONFIG)).default;
    return config.vite?.define?.__BUILD_ID__ as string | undefined;
  };

  afterAll(() => {
    vi.doUnmock('astro/config');
    vi.doUnmock('@astrojs/cloudflare');
    vi.doUnmock('@astrojs/svelte');
    vi.resetModules();
  });

  it('is set once in astro.config.mjs and reaches the bundle', async () => {
    const id = await load();
    expect(id).toMatch(/^"[0-9a-z]+-[0-9a-f]{8}"$/);
  });

  it('is a new id for every build, so a rebuild never reuses old entries', async () => {
    expect(await load()).not.toBe(await load());
  });

  it('is the one the cache reads, with nothing in the middleware to replace it', () => {
    const middleware = readFileSync(join(__dirname, '../middleware.ts'), 'utf8');
    expect(middleware).toContain('__BUILD_ID__');
    expect(middleware).not.toMatch(/Date\.now|Math\.random|randomUUID|crypto\.getRandomValues/);
  });
});

describe('which finished pages may be kept', () => {
  it('keeps a successful HTML page', () => {
    expect(isCacheableResponse(html())).toBe(true);
    expect(PUBLIC_CACHE_CONTROL).toBe('public, max-age=0, s-maxage=60');
  });

  it('keeps nothing else', () => {
    expect(isCacheableResponse(html({ status: 404 }))).toBe(false);
    expect(isCacheableResponse(html({ status: 500 }))).toBe(false);
    expect(
      isCacheableResponse(new Response(null, { status: 301, headers: { Location: '/' } })),
    ).toBe(false);
    expect(isCacheableResponse(Response.json({ ok: true }))).toBe(false);
    expect(
      isCacheableResponse(new Response('x', { headers: { 'Content-Type': 'text/plain' } })),
    ).toBe(false);
  });

  it('never keeps a page that sets a cookie or says it is private', () => {
    expect(isCacheableResponse(html({ headers: { 'Set-Cookie': 'a=b' } }))).toBe(false);
    expect(isCacheableResponse(html({ headers: { 'Cache-Control': 'private' } }))).toBe(false);
    expect(isCacheableResponse(html({ headers: { 'Cache-Control': 'no-store' } }))).toBe(false);
    expect(isCacheableResponse(html({ headers: { 'Cache-Control': 'max-age=0, no-cache' } }))).toBe(
      false,
    );
  });
});

describe('public pages do not depend on what the cache leaves out', () => {
  const root = join(__dirname, '..');
  const PRIVATE = /^(admin|api|auth|media)$|^(Admin\.astro)$/;

  function sources(dir: string): string[] {
    return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      if (PRIVATE.test(entry.name)) return [];
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.(astro|ts)$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [path] : [];
    });
  }

  it('builds the canonical and share addresses from the path alone', () => {
    const base = readFileSync(join(root, 'layouts/Base.astro'), 'utf8');
    expect(base).toMatch(/const canonical = new URL\(Astro\.url\.pathname, Astro\.site\)/);
    const story = readFileSync(join(root, 'components/article/ArticlePage.astro'), 'utf8');
    expect(story).toContain(
      'new URL(storyUrl(story), import.meta.env.DEV ? Astro.url : Astro.site).toString()',
    );
  });

  it('never writes the address query into a page, only forwards it to a redirect or rewrite', () => {
    const query = /\bAstro\.url\.(search|href)\b|\bAstro\.url\.toString\(|\bAstro\.request\.url\b/g;
    const offenders = ['pages', 'layouts', 'components'].flatMap((dir) =>
      sources(dir).flatMap((file) => {
        const text = readFileSync(join(root, file), 'utf8');
        return [...text.matchAll(query)]
          .filter(
            (use) =>
              !text
                .slice(Math.max(0, use.index - 160), use.index)
                .match(/Astro\.(redirect|rewrite)\(/),
          )
          .map((use) => `${file}: ${use[0]}`);
      }),
    );
    expect(offenders).toEqual([]);
  });
});
