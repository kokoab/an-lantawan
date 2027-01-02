import { administration, publishing } from '../../core/newsroom-navigation';

const tools = new Set([
  ...publishing.map((item) => item[3]),
  ...administration.map((item) => item[3]),
  '/admin/sportsfest/archive',
  '/admin/sportsfest/tribus',
]);
const website = new Set([
  '/admin/home',
  '/admin/sections',
  '/admin/menus',
  '/admin/settings',
  '/admin/redirects',
]);
export const toolPath = (path: string) => path.replace(/\/+$/, '');
export const isTool = (path: string) => tools.has(toolPath(path));
export const activeTool = (path: string) => (website.has(path) ? '/admin/home' : path);

/** Never import a remote script, island bootstrap or inline style from a fetched page.
 * Only the named, same-origin server-rendered form panels belong to the live shell. */
export async function fetchTool(url: URL, owner: number, signal: AbortSignal) {
  if (url.origin !== location.origin || !isTool(url.pathname)) throw Error('Invalid admin page.');
  const response = await fetch(url, {
    signal,
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'text/html' },
  });
  if (response.redirected || response.status === 401 || response.status === 403) return null;
  if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html'))
    throw Error('The page couldn’t load. Try again.');
  const incoming = new DOMParser().parseFromString(await response.text(), 'text/html');
  const panel = incoming.getElementById('nr-tool');
  if (
    !panel ||
    panel.dataset.path !== toolPath(url.pathname) ||
    panel.dataset.editor !== String(owner) ||
    !panel.querySelector(':scope > main.admin-main') ||
    panel.querySelector('astro-island,script,style,iframe,object,embed,base,link')
  )
    return null;
  const styles = [...incoming.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
  await Promise.all(styles.map((link) => loadStyle(link.href)));
  return { panel, title: incoming.title };
}

async function loadStyle(href: string) {
  const url = new URL(href, location.href);
  if (
    url.origin !== location.origin ||
    (!import.meta.env.DEV && !/^\/_astro\/[\w.-]+\.css$/.test(url.pathname))
  )
    return;
  const existing = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find(
    (el) => el.href === url.href,
  );
  if (existing?.sheet) return;
  await new Promise<void>((resolve, reject) => {
    const link = existing ?? document.createElement('link');
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener(
      'error',
      () => {
        link.remove();
        reject(Error('The page styles couldn’t load. Try again.'));
      },
      { once: true },
    );
    if (!existing) {
      link.rel = 'stylesheet';
      link.href = url.href;
      document.head.appendChild(link);
    }
  });
}

/** Leave the Website heading, links, scroll position within the strip and keyboard
 * focus in the current document. Only swap page-specific forms, actions and dialogs. */
export function replaceWebsiteContent(root: HTMLElement, incoming: HTMLElement, path: string) {
  const main = root.querySelector<HTMLElement>(':scope > main');
  const tabs = main?.querySelector<HTMLElement>(':scope > .admin-views[aria-label="Website"]');
  const fresh = incoming.querySelector<HTMLElement>(':scope > main');
  const newTabs = fresh?.querySelector(':scope > .admin-views[aria-label="Website"]');
  const header = main?.querySelector(':scope > .admin-head');
  if (!main || !fresh || !tabs || !newTabs || !header) return false;

  header.querySelector('.admin-actions')?.remove();
  const actions = fresh.querySelector(':scope > .admin-head > .admin-actions');
  if (actions) header.appendChild(actions);
  for (const link of tabs.querySelectorAll<HTMLAnchorElement>('a')) {
    if (link.pathname === path) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  while (tabs.nextSibling) tabs.nextSibling.remove();
  while (newTabs.nextSibling) main.appendChild(newTabs.nextSibling);
  while (main.nextSibling) main.nextSibling.remove();
  while (fresh.nextSibling) root.appendChild(fresh.nextSibling);
  main.scrollTop = 0;
  tabs.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
