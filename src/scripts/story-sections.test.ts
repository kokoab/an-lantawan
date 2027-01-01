import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import script from './story-sections.js?raw';

function section(left: number, storage?: Map<string, string>) {
  const window = new EventTarget();
  const row = {
    clientWidth: 390,
    scrollWidth: 606,
    scrollLeft: 0,
    getBoundingClientRect: () => ({ left: 0, right: row.clientWidth }),
    querySelector: () => ({
      getBoundingClientRect: () => ({
        left: left - row.scrollLeft,
        right: left + 100 - row.scrollLeft,
      }),
    }),
  };
  runInNewContext(script, {
    window,
    document: {
      currentScript: { parentElement: {} },
      getElementById: () => row,
      addEventListener() {},
    },
    MutationObserver: class {
      constructor(private callback: () => void) {}
      observe() {
        this.callback();
      }
      disconnect() {}
    },
    sessionStorage: storage && {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    ResizeObserver: class {
      observe() {}
    },
  });
  return { row, window };
}

it('keeps a manually scrolled section row still when the next link is visible', () => {
  const storage = new Map<string, string>();
  const first = section(150, storage);
  first.row.scrollLeft = 117;
  first.window.dispatchEvent(new Event('pagehide'));
  expect(section(365, storage).row.scrollLeft).toBe(117);
});

it('reveals a clipped selection before paint and after history restoration without storage', () => {
  const { row, window } = section(345);
  expect(row.scrollLeft).toBe(200);
  row.scrollLeft = 0;
  window.dispatchEvent(new Event('pageshow'));
  expect(row.scrollLeft).toBe(200);
});
