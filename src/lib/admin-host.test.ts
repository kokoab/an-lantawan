import { describe, expect, it } from 'vitest';
import { adminRedirect } from './admin-host';

describe('newsroom domain', () => {
  const at = (path: string, method = 'GET', host = 'admin.anlantawan.com') => {
    const url = new URL(`https://${host}${path}`);
    return adminRedirect(url, url.pathname, method);
  };

  it('opens the authenticated workspace and keeps deep links', () => {
    expect(at('/?create=1')).toBe('/admin?create=1');
    expect(at('/', 'HEAD')).toBe('/admin');
    for (const path of [
      '/admin',
      '/admin/stories/1002/preview',
      '/admin/connections?code=abc',
      '/auth/callback?state=xyz',
      '/api/admin/stories',
      '/media/cover.webp',
      '/_astro/editor.js',
      '/newsroom-sw.js',
      '/newsroom.webmanifest',
      '/newsroom-icons.svg',
    ])
      expect(at(path)).toBeNull();
  });

  it('keeps public links canonical without forwarding writes or changing other hosts', () => {
    expect(at('/print/urugyas-2025?page=1')).toBe(
      'https://anlantawan.com/print/urugyas-2025?page=1',
    );
    expect(at('//example.org/path')).toBe('https://anlantawan.com//example.org/path');
    expect(at('/news', 'POST')).toBeNull();
    for (const host of [
      'anlantawan.com',
      'www.anlantawan.com',
      'localhost',
      'an-lantawan.anlantawan.workers.dev',
    ]) {
      expect(at('/', 'GET', host)).toBeNull();
      expect(at('/admin', 'GET', host)).toBeNull();
    }
  });
});
