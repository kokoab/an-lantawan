import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import opening from './opening.js?raw';

afterEach(() => vi.useRealTimers());

// Run the same pre-paint script Astro embeds, before the browser restores scroll.
function home(
  storage: Map<string, string> | null,
  type = 'navigate',
  { hash = '', referrer = '' } = {},
) {
  vi.useFakeTimers();
  const window = Object.assign(new EventTarget(), { scrollY: 0, scrollTo: vi.fn() });
  const history = { scrollRestoration: 'auto' };
  const classes = new Set<string>();
  const layer = Object.assign(new EventTarget(), {
    hidden: true,
    classList: { contains: () => false, add: (name: string) => classes.add(name) },
  });
  const document = Object.assign(new EventTarget(), {
    referrer,
    querySelector: () => layer,
    documentElement: { dataset: {} },
  });
  runInNewContext(opening, {
    window,
    history,
    location: { hash, origin: 'https://example.org' },
    document,
    performance: { getEntriesByType: () => [{ type }] },
    sessionStorage: storage && {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    AbortController,
    clearTimeout,
    setTimeout,
  });
  return { window, document, layer, classes, history };
}

it('plays the same full opening on first visit and reload at the top', () => {
  const storage = new Map<string, string>();
  for (const type of ['navigate', 'reload']) {
    const { window, layer, classes, history } = home(storage, type);
    window.dispatchEvent(new Event('pageshow'));
    expect(history.scrollRestoration).toBe(type === 'reload' ? 'manual' : 'auto');
    expect(layer.hidden).toBe(false);
    vi.advanceTimersByTime(939);
    expect(classes.has('departing')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(classes.has('departing')).toBe(true);
    layer.dispatchEvent(new Event('animationend'));
    expect(history.scrollRestoration).toBe('auto');
    expect(layer.hidden).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
  }
  expect(home(storage).layer.hidden).toBe(true);
});

it('skips a scrolled reload even after dismissal and replays after returning to the top', () => {
  const storage = new Map<string, string>();
  const first = home(storage);
  first.window.dispatchEvent(new Event('pointerdown'));
  expect(first.layer.hidden).toBe(true);
  first.window.scrollY = 720;
  first.window.dispatchEvent(new Event('pagehide'));
  const restored = home(storage, 'reload');
  expect(restored.layer.hidden).toBe(true);
  expect(restored.history.scrollRestoration).toBe('manual');
  restored.document.dispatchEvent(new Event('DOMContentLoaded'));
  expect(restored.window.scrollTo).toHaveBeenCalledWith(0, 720);
  restored.window.dispatchEvent(new Event('pageshow'));
  vi.advanceTimersByTime(700);
  expect(restored.history.scrollRestoration).toBe('auto');
  const native = home(storage, 'reload');
  native.window.scrollY = 725;
  native.document.dispatchEvent(new Event('DOMContentLoaded'));
  expect(native.window.scrollTo).not.toHaveBeenCalled();
  restored.window.dispatchEvent(new Event('pagehide'));
  expect(home(storage, 'reload').layer.hidden).toBe(false);
});

it('skips internal visits, history traversal, anchors and unavailable storage', () => {
  expect(home(new Map(), 'navigate', { referrer: 'https://example.org/news' }).layer.hidden).toBe(
    true,
  );
  expect(home(new Map(), 'back_forward').layer.hidden).toBe(true);
  expect(home(new Map(), 'reload', { hash: '#main' }).layer.hidden).toBe(true);
  expect(home(null).layer.hidden).toBe(true);
});
