import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import script from './theme.js?raw';

function page(
  scope: 'website' | 'workspace',
  storage = new Map<string, string>(),
  blocked = false,
) {
  const window = new EventTarget();
  const system = Object.assign(new EventTarget(), { matches: true });
  const root = { dataset: { theme: '' } };
  const bar = { content: '#ffffff', dataset: { scope, dark: '#121212' } };
  const choices = ['system', 'light', 'dark'].map((value) => ({
    value,
    checked: false,
    matches: (selector: string) => selector === 'input[data-theme-choice]',
  }));
  const button = {
    title: '',
    pressed: '',
    setAttribute(name: string, value: string) {
      if (name === 'aria-pressed') this.pressed = value;
    },
  };
  let ready = false;
  const events = new Map<string, (event: { target: unknown }) => void>();
  const document = {
    documentElement: root,
    querySelector: () => bar,
    querySelectorAll(selector: string) {
      if (!ready) return [];
      return selector === '[data-theme-toggle]' ? [button] : choices;
    },
    addEventListener(name: string, listener: (event: { target: unknown }) => void) {
      events.set(name, listener);
    },
  };
  runInNewContext(script, {
    document,
    window,
    matchMedia: () => system,
    localStorage: blocked
      ? undefined
      : { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
  });
  const firstPaint = root.dataset.theme;
  ready = true;
  events.get('DOMContentLoaded')?.({ target: document });
  return {
    firstPaint,
    bar,
    button,
    theme: () => root.dataset.theme,
    selected: () => choices.filter((choice) => choice.checked).map((choice) => choice.value),
    select: (value: string) =>
      events.get('change')?.({ target: choices.find((choice) => choice.value === value) }),
    toggle: () =>
      events.get('click')?.({ target: { closest: (s: string) => s === '[data-theme-toggle]' } }),
    setSystem(dark: boolean) {
      system.matches = dark;
      system.dispatchEvent(new Event('change'));
    },
    restore: () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })),
    storageChanged: (key: string | null) =>
      window.dispatchEvent(Object.assign(new Event('storage'), { key })),
  };
}

it.each(['website', 'workspace'] as const)('follows the device by default on %s', (scope) => {
  const view = page(scope);
  expect(view.firstPaint).toBe('dark');
  expect(view.selected()).toEqual(['system']);
  expect(view.button.pressed).toBe('true');
  view.setSystem(false);
  expect(view.theme()).toBe('light');
  expect(view.button.pressed).toBe('false');
  view.setSystem(true);
  expect(view.theme()).toBe('dark');
});

it('stores each top bar choice separately and restores it before paint', () => {
  const storage = new Map<string, string>();
  const site = page('website', storage);
  site.setSystem(false);
  site.toggle();
  expect(site.selected()).toEqual(['dark']);
  expect(site.button.title).toBe('Switch to light mode');
  expect(site.bar.content).toBe('#121212');
  const workspace = page('workspace', storage);
  expect(workspace.selected()).toEqual(['system']);
  workspace.toggle();
  expect(workspace.selected()).toEqual(['light']);
  expect(workspace.bar.content).toBe('#ffffff');
  workspace.setSystem(false);
  workspace.setSystem(true);
  expect(workspace.theme()).toBe('light');
  expect(page('workspace', storage).firstPaint).toBe('light');
  expect(page('website', storage).firstPaint).toBe('dark');
});

it('remembers an explicit System selection and updates restored and open tabs', () => {
  const storage = new Map([['an-lantawan:theme:website', 'invalid']]);
  const site = page('website', storage);
  expect(site.firstPaint).toBe('dark');
  site.select('light');
  site.select('system');
  expect(page('website', storage).firstPaint).toBe('dark');
  page('website', storage).select('light');
  site.restore();
  expect(site.selected()).toEqual(['light']);
  page('website', storage).toggle();
  site.storageChanged('an-lantawan:theme:workspace');
  expect(site.theme()).toBe('light');
  site.storageChanged('an-lantawan:theme:website');
  expect(site.theme()).toBe('dark');
  storage.clear();
  site.storageChanged(null);
  expect(site.selected()).toEqual(['system']);
  expect(site.theme()).toBe('dark');
});

it('keeps the toggle and menu usable when storage is blocked', () => {
  const site = page('website', undefined, true);
  expect(site.firstPaint).toBe('dark');
  site.toggle();
  expect(site.theme()).toBe('light');
  site.select('dark');
  expect(site.button.pressed).toBe('true');
  expect(site.selected()).toEqual(['dark']);
});
