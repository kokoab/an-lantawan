import { parsePage } from '../../core/paging';
import { required } from './dom';

export function pageLink(root: HTMLElement) {
  const copy = required<HTMLButtonElement>(root, '[data-copy-page]');
  const status = required(root, '[data-copy-status]');
  const fallback = required<HTMLDialogElement>(root, '[data-copy-dialog]');
  const field = required<HTMLInputElement>(fallback, 'input');
  let page = 1;
  let timer = 0;

  const address = () => {
    const url = new URL(location.href);
    url.searchParams.set('page', String(page));
    return url.href;
  };

  copy.addEventListener('click', async () => {
    const number = page;
    const link = address();
    clearTimeout(timer);
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(link);
      status.textContent = `Link to page ${number} copied.`;
      timer = window.setTimeout(() => {
        status.textContent = '';
      }, 2500);
    } catch {
      field.value = link;
      fallback.showModal();
      field.focus();
      field.select();
    }
  });

  return {
    fallback,
    initial(count: number) {
      return Math.min(parsePage(new URL(location.href).searchParams.get('page')) ?? 1, count);
    },
    settle(number: number) {
      page = number;
      copy.disabled = false;
      copy.title = `Copy link to page ${page}`;
      copy.setAttribute('aria-label', copy.title);
      // A plain issue URL already opens the cover. Copies always name the page explicitly.
      if (page === 1 && !new URL(location.href).searchParams.has('page')) return;
      const link = address();
      if (link === location.href) return;
      try {
        window.history.replaceState(window.history.state, '', link);
      } catch {
        // Some browsers throttle history writes. Reading and copying still work.
      }
    },
  };
}
