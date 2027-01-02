const ADMIN_HOST = 'admin.anlantawan.com';

// Keep the existing admin URLs and same-origin API, OAuth, asset and media requests.
// Public pages belong on the publication's canonical host.
export function adminRedirect(url: URL, path: string, method: string) {
  if (url.hostname !== ADMIN_HOST || (method !== 'GET' && method !== 'HEAD')) return null;
  if (path === '/') return `/admin${url.search}`;
  if (/^\/(?:admin|auth|api|media|_astro|pdfjs|audio)(?:\/|$)/.test(path)) return null;
  if (/^\/(?:newsroom[-.]|favicon\.)/.test(path)) return null;
  return `https://anlantawan.com${url.pathname}${url.search}`;
}
