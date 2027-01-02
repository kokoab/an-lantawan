import { mount, unmount } from 'svelte';
import DatePicker from '../components/newsroom/DatePicker.svelte';
import Select from '../components/newsroom/Select.svelte';
import { slidingUnderline } from '../components/newsroom/slidingUnderline';
import { initHome } from './admin-home';
import { initMedia } from './admin-media-pdf';
import { initPrint } from './admin-print';
import { initStaff } from './admin-staff';
import { initSumat } from './sumat-inbox';

/** Keep the original form controls for validation, submission and no-script visits. */
function attachPicker(field: HTMLSelectElement | HTMLInputElement, signal: AbortSignal) {
  const label = field.labels?.[0];
  const name = field.getAttribute('aria-label') || label?.textContent?.trim() || field.name;
  const host = document.createElement('div');
  host.className = 'admin-select';
  field.parentNode?.insertBefore(host, field);
  const props = {
    label: name,
    hideLabel: true,
    disabled: field.disabled,
    value: field.value,
    onchange(value: string | number) {
      field.value = String(value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    },
  };
  // Sportsfest submits one Manila datetime. Keep the ticket form's date and time controls.
  if (field instanceof HTMLInputElement && field.type === 'datetime-local') {
    const [date, clock] = field.value.split('T');
    const time = document.createElement('input');
    time.type = 'time';
    time.className = 'nr-field';
    time.setAttribute('aria-label', 'Time in Manila');
    time.value = clock ?? '';
    time.required = true;
    time.disabled = field.disabled || !date;
    field.parentNode?.insertBefore(time, field);
    const update = props.onchange;
    props.value = date;
    props.onchange = (day) => {
      props.value = String(day);
      time.disabled = field.disabled || !day;
      if (!day) time.value = '';
      update(day && time.value ? `${day}T${time.value}` : '');
    };
    time.addEventListener('input', () => props.onchange(props.value), { signal });
    signal.addEventListener('abort', () => time.remove(), { once: true });
  }
  const select =
    field instanceof HTMLInputElement
      ? mount(DatePicker, {
          target: host,
          props: { ...props, required: field.required, min: field.min },
        })
      : mount(Select, {
          target: host,
          props: {
            ...props,
            searchable: field.options.length > 8 || !!field.querySelector('[data-avatar]'),
            options: Array.from(field.options, (option) => ({
              value: option.value,
              label: option.label,
              disabled: option.disabled,
              person:
                option.dataset.avatar === undefined
                  ? undefined
                  : { name: option.label, avatarUrl: option.dataset.avatar },
              description: option.dataset.position,
            })),
          },
        });
  const trigger = host.querySelector('button');
  if (trigger) {
    if (label?.htmlFor) label.htmlFor = trigger.id;
    for (const attr of ['aria-invalid', 'aria-describedby']) {
      const value = field.getAttribute(attr);
      if (value) trigger.setAttribute(attr, value);
    }
    field.addEventListener(
      'invalid',
      (e) => {
        e.preventDefault();
        trigger.focus();
        trigger.click();
      },
      { signal },
    );
  }
  field.hidden = true;
  signal.addEventListener(
    'abort',
    () => {
      void unmount(select);
      host.remove();
      if (label?.htmlFor) label.htmlFor = field.id;
      field.hidden = false;
    },
    { once: true },
  );
}

/** Initialize each fresh server-rendered page once. Dispose document events and uploads on swap. */
export function attachAdmin(root: HTMLElement, path: string, from?: string) {
  const controller = new AbortController();
  const { signal } = controller;
  const tabs = root.querySelector<HTMLElement>('.admin-views');
  const line = tabs ? slidingUnderline(tabs, from) : undefined;
  const modified = new Set<HTMLFormElement>();

  // Buttons that archive, delete or overwrite ask first. The question names what will happen.
  root.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest<HTMLElement>('[data-confirm]');
      if (button && !window.confirm(button.dataset.confirm ?? 'Are you sure?')) {
        event.preventDefault();
      }
    },
    { signal },
  );

  // Dialogs open and close from buttons that name them.
  for (const button of root.querySelectorAll<HTMLElement>('[data-open-dialog]')) {
    button.addEventListener('click', () => {
      const dialog = document.getElementById(button.dataset.openDialog ?? '');
      if (dialog instanceof HTMLDialogElement) dialog.showModal();
    });
  }
  for (const button of root.querySelectorAll<HTMLElement>('[data-close-dialog]')) {
    button.addEventListener('click', () => button.closest('dialog')?.close());
  }

  for (const field of root.querySelectorAll(
    'select:not([hidden], [multiple]), input:is([type=date], [type=datetime-local]):not([hidden])',
  )) {
    if (
      (field instanceof HTMLSelectElement || field instanceof HTMLInputElement) &&
      !field.closest('astro-island')
    )
      attachPicker(field, signal);
  }

  // Filter menus apply as soon as a choice is made.
  for (const el of root.querySelectorAll<HTMLElement>('[data-autosubmit]')) {
    if (el instanceof HTMLSelectElement) {
      el.addEventListener('change', () => el.form?.requestSubmit());
    }
  }

  // A slug field follows its title until someone edits the slug by hand.
  for (const input of root.querySelectorAll<HTMLElement>('[data-slug-from]')) {
    if (!(input instanceof HTMLInputElement)) continue;
    const source = document.getElementById(input.dataset.slugFrom ?? '');
    if (!(source instanceof HTMLInputElement)) continue;
    let touched = input.value !== '';
    input.addEventListener('input', () => {
      touched = input.value !== '';
    });
    source.addEventListener('input', () => {
      if (touched) return;
      input.value = source.value
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80)
        .replace(/-+$/, '');
    });
  }

  // PDF submissions must preventDefault before the dirty guard handles a native submit.
  if (path === '/admin/media') initMedia(signal);

  // Forms marked data-unsaved warn before leaving with changes that weren't saved.
  for (const form of root.querySelectorAll<HTMLFormElement>('form[data-unsaved]')) {
    if (form.hasAttribute('data-staged')) modified.add(form);
    form.addEventListener('saved', () => modified.delete(form));
    const changed = () => modified.add(form);
    form.addEventListener('input', changed);
    form.addEventListener('change', changed);
    form.addEventListener('submit', (event) => {
      queueMicrotask(() => {
        const target = event.submitter?.getAttribute('formtarget') || form.target;
        if (!event.defaultPrevented && (!target || target === '_self')) modified.delete(form);
      });
    });
  }
  window.addEventListener(
    'beforeunload',
    (event) => {
      if (modified.size) event.preventDefault();
    },
    { signal },
  );

  if (path === '/admin/home') initHome();
  if (path === '/admin/staff') initStaff();
  if (path === '/admin/sumat') initSumat(signal);
  if (path === '/admin/print' || path.startsWith('/admin/print/')) initPrint(signal);
  if (path === '/admin/overview') {
    for (const el of root.querySelectorAll<HTMLInputElement>('[data-autosubmit-check]')) {
      el.addEventListener('change', () => el.form?.requestSubmit());
    }
  }
  return {
    dirty: () => modified.size > 0,
    release: () => modified.clear(),
    destroy() {
      controller.abort();
      line?.destroy();
    },
  };
}
