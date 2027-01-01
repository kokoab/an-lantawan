import { afterEach, expect, it, vi } from 'vitest';
import { gestures } from './gestures';
import { paint } from './paint';

const rasterize = vi.hoisted(() => vi.fn());
const getPage = vi.hoisted(() => vi.fn(async (_number: number) => ({})));
vi.mock('./pdf', () => ({
  openPdf: () => ({ promise: Promise.resolve({ numPages: 12, getPage }), destroy() {} }),
  rasterize,
}));
vi.mock('./paint', () => ({ paint: vi.fn() }));
vi.mock('./gestures', () => ({ gestures: vi.fn() }));
const playTurn = vi.hoisted(() => vi.fn());
vi.mock('./controls', () => ({ setupControls: () => playTurn }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  getPage.mockReset();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function reader(query = '', preview = false) {
  const location = new URL(`https://example.org/print/issue${query}`);
  const replaceState = vi.fn((_state, _title, link) => {
    location.href = link;
  });
  const copy = Object.assign(new EventTarget(), { disabled: true, setAttribute: vi.fn() });
  const status = { textContent: '' };
  const field = { value: '', focus: vi.fn(), select: vi.fn() };
  const fallback = {
    open: false,
    showModal() {
      this.open = true;
    },
    querySelector: () => field,
  };
  const writeText = vi.fn(async (_link: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('location', location);
  let resize!: () => void;
  const render = vi.fn();
  const count = { textContent: '' };
  const element = {
    hidden: true,
    clientWidth: 1440,
    clientHeight: 756,
    width: 0,
    height: 0,
    style: {},
    getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }),
    classList: { toggle() {} },
    pageLabel: '',
    setAttribute(name: string, value: string) {
      if (name === 'aria-label' && value.startsWith('Pages ')) this.pageLabel = value;
    },
  };
  const prev = { disabled: true };
  const next = { disabled: true };
  const buttons: EventTarget[] = [];
  const grid = {
    replaceChildren() {
      buttons.length = 0;
    },
    appendChild(button: EventTarget) {
      buttons.push(button);
    },
    querySelector: () => null,
  };
  const root = Object.assign(new EventTarget(), {
    dataset: { url: 'issue.pdf' },
    classList: { contains: (name: string) => preview && name === 'preview', toggle() {} },
    querySelector: (selector: string) => {
      if (selector === '[data-copy-page]') return copy;
      if (selector === '[data-copy-status]') return status;
      if (selector === '[data-copy-dialog]') return fallback;
      if (selector === '[data-count]') return count;
      if (selector === '.reader-grid') return grid;
      if (selector === 'dialog') return { showModal() {}, close() {} };
      return element;
    },
    querySelectorAll: (selector: string) =>
      selector === '[data-prev]' ? [prev] : selector === '[data-next]' ? [next] : [],
  });
  const jump = (n: number) => {
    root.dispatchEvent(new Event('browsepages'));
    buttons[n - 1].dispatchEvent(new Event('click'));
  };
  const document = Object.assign(new EventTarget(), {
    querySelectorAll: () => [root],
    querySelector: () => null,
    createElement: (name: string) =>
      name === 'button' ? Object.assign(new EventTarget(), { setAttribute() {} }) : {},
  });
  vi.stubGlobal('document', document);
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { setTimeout, history: { state: { id: 1 }, replaceState } }),
  );
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) =>
    tick(performance.now() + 1000),
  );
  const key = (key: string) => document.dispatchEvent(Object.assign(new Event('keydown'), { key }));
  const pages = (numbers: number[]) =>
    numbers.map((number) => ({
      number,
      width: 480,
      height: 690,
      canvas: { width: 720, height: 1035 },
      page: { render, getViewport: () => ({ width: 480 }), cleanup: vi.fn() },
    }));
  rasterize.mockImplementation(async (_doc, numbers) => pages(numbers));
  return {
    location,
    replaceState,
    copy,
    status,
    field,
    fallback,
    writeText,
    count,
    key,
    jump,
    pages,
    render,
    element,
    root,
    prev,
    next,
    resize: () => resize(),
  };
}

it('reveals the issue once, after painting the first requested spread', async () => {
  vi.useFakeTimers();
  const { element, key } = reader('?page=8');
  const reveal = vi.fn(() => element.pageLabel);
  document.addEventListener('reader-settled', reveal);
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  expect(reveal).toHaveReturnedWith('Pages 8–9 / 12');
  expect(paint).toHaveBeenCalledBefore(reveal);
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(1000);
  expect(reveal).toHaveBeenCalledTimes(1);
});

it('uncovers the PDF fallback when the first spread fails', async () => {
  vi.useFakeTimers();
  const { element } = reader();
  rasterize.mockRejectedValueOnce(new Error('unavailable'));
  const reveal = vi.fn(() => element.hidden);
  document.addEventListener('reader-settled', reveal);
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  expect(reveal).toHaveReturnedWith(false);
});

it('lets Home supersede a pending End and immediately accepts the next turn', async () => {
  const { count, key, pages } = reader();
  let releaseEnd!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseEnd = resolve;
  });
  rasterize.mockImplementation(async (_doc, numbers: number[]) => {
    if (numbers[0] === 12) await pending;
    return pages(numbers);
  });
  await import('./index');
  await vi.waitFor(() => expect(count.textContent).toBe('1 / 12'));
  key('End');
  key('Home');
  releaseEnd();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(count.textContent).toBe('1 / 12');
  key('End');
  key('Home');
  key('ArrowRight');
  await vi.waitFor(() => expect(count.textContent).toBe('2–3 / 12'));
});

async function mounted() {
  vi.useFakeTimers();
  const fixture = reader();
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  expect(fixture.count.textContent).toBe('1 / 12');
  return fixture;
}

it.each([
  [393, 578, 3, 3],
  [393, 578, 4, 3],
  [390, 740, 2, 2],
  [1200, 800, 3, 2],
  [750, 1280, 3, 2.5],
])(
  'fits a %i × %i reader at device density %i within the canvas budget',
  async (width, height, dpr, ratio) => {
    vi.useFakeTimers();
    const { element } = reader();
    element.clientWidth = width;
    element.clientHeight = height;
    vi.stubGlobal('devicePixelRatio', dpr);
    await import('./index');
    await vi.advanceTimersByTimeAsync(0);
    expect([element.width, element.height]).toEqual([width * ratio, height * ratio]);
    expect(rasterize.mock.calls[0][3]).toBe(ratio);
  },
);

it('keeps fit and the warmed spread while sharpening only visible pixels, even on a pan', async () => {
  const { key, render, element } = await mounted();
  render.mockImplementation(() => ({ promise: Promise.resolve(), cancel() {} }));
  const [, view, zoom, pan] = vi.mocked(gestures).mock.calls[0];
  zoom(4, -100, 60);
  expect(view).toEqual({ zoom: 4, x: 300, y: -180 });
  expect(render).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(80);
  expect(render).toHaveBeenCalledTimes(1);
  const { canvas, transform } = render.mock.calls[0][0];
  expect([canvas.width, canvas.height]).toEqual([element.width - 60, element.height]);
  expect(transform).toEqual([4, 0, 0, 4, expect.closeTo(0), -1182]);
  expect(view).toEqual({ zoom: 4, x: 300, y: -180 });
  view.x = 120;
  pan();
  await vi.advanceTimersByTimeAsync(80);
  expect(render.mock.calls[1][0].transform[4]).toBe(-120);
  expect(rasterize).toHaveBeenCalledTimes(2);
  key('0');
  expect(canvas.width).toBe(0);
  expect(render.mock.calls[1][0].canvas.width).toBe(0);
  expect(view).toEqual({ zoom: 1, x: 0, y: 0 });
});

it.each(['0', 'ArrowRight', '+', 'resize'])(
  'discards a late detail render after %s',
  async (action) => {
    const { key, render, element, resize, count } = await mounted();
    const { promise, resolve } = Promise.withResolvers<void>();
    const cancel = vi.fn();
    render.mockReturnValue({ promise, cancel });
    key('+');
    key('+');
    await vi.advanceTimersByTimeAsync(80);
    expect(render).toHaveBeenCalledTimes(1);
    const { canvas } = render.mock.calls[0][0];
    if (action === 'resize') {
      element.clientWidth = 390;
      resize();
    } else key(action);
    expect(cancel).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    const draws = vi.mocked(paint).mock.calls.length;
    resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(canvas.width).toBe(0);
    expect(paint).toHaveBeenCalledTimes(draws);
    if (action === 'ArrowRight') expect(count.textContent).toBe('2–3 / 12');
  },
);

it('only fetches page proxies during a turn and waits until landing to draw the following spread', async () => {
  const { key, count } = await mounted();
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => {
    frame = tick;
  });
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  frame(performance.now() + 100);
  expect(count.textContent).toBe('2–3 / 12');
  expect(visible()).toEqual([1]);
  expect(rasterize.mock.calls.map(([, numbers]) => numbers)).toEqual([[1], [2, 3]]);
  expect(getPage.mock.calls).toEqual([[4], [5]]);
  frame(performance.now() + 860);
  expect(visible()).toEqual([2, 3]);
  expect(rasterize).toHaveBeenCalledTimes(3);
});

it('limits mixed-size pages to the visible crop at the actual output density', async () => {
  const { key, render, element } = await mounted();
  render.mockImplementation(() => ({ promise: Promise.resolve(), cancel() {} }));
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  const sheets = vi.mocked(paint).mock.lastCall?.[1];
  if (!sheets) throw new Error('Missing spread');
  Object.assign(sheets[0], { width: 300, height: 200 });
  Object.assign(sheets[1], { width: 500, height: 600 });
  element.width *= 2;
  element.height *= 2;
  const [, view, zoom, pan] = vi.mocked(gestures).mock.calls[0];
  zoom(4);
  await vi.advanceTimersByTimeAsync(80);
  expect(render).toHaveBeenCalledTimes(2);
  const [left, right] = render.mock.calls.map(([args]) => args);
  expect([left.canvas.width, right.canvas.width]).toEqual([640, 2240]);
  expect([left.canvas.height, right.canvas.height]).toEqual([1512, 1512]);
  expect(left.transform).toEqual([8, 0, 0, 8, -1760, -44]);
  expect(right.transform[5]).toBe(-1644);
  expect(sheets[0].detail).toMatchObject({ x: 220, y: 5.5, width: 80, height: 189 });
  view.x = -400;
  pan();
  await vi.advanceTimersByTimeAsync(80);
  expect(render).toHaveBeenCalledTimes(3);
  expect(sheets[0].detail).toBeUndefined();
  expect(left.canvas.width).toBe(0);
});

it('keeps the fitted page usable if PDF detail fails', async () => {
  const { key, render, count } = await mounted();
  render.mockImplementation(() => ({
    promise: Promise.reject(new Error('render failed')),
    cancel() {},
  }));
  key('+');
  key('+');
  await vi.advanceTimersByTimeAsync(80);
  expect(render.mock.calls[0][0].canvas.width).toBe(0);
  expect(vi.mocked(paint).mock.lastCall?.[1][0].canvas.width).toBe(720);
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('2–3 / 12');
});

it('cancels superseded fit work during resize without losing zoom or pan', async () => {
  const { element, resize, pages, render } = await mounted();
  const [, view, zoom] = vi.mocked(gestures).mock.calls[0];
  const pending = Promise.withResolvers<void>();
  render.mockImplementation(() => ({ promise: Promise.resolve(), cancel() {} }));
  zoom(4, 20, 30);
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await pending.promise;
    return pages(numbers);
  });
  element.clientWidth = 800;
  resize();
  await vi.advanceTimersByTimeAsync(100);
  const signal = rasterize.mock.lastCall?.[4];
  element.clientWidth = 390;
  resize();
  await vi.advanceTimersByTimeAsync(150);
  expect(signal.aborted).toBe(true);
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(element.width).toBe(390);
  expect(view).toEqual({ zoom: 4, x: -60, y: -90 });
  expect(render.mock.calls[0][0].canvas.width).toBe(390);
});

it('warms only the preceding spread at End and reuses it on ArrowLeft', async () => {
  const { key, count } = await mounted();
  rasterize.mockClear();
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('12 / 12');
  expect(rasterize.mock.calls.map(([, numbers]) => numbers)).toEqual([[12], [10, 11]]);
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('10–11 / 12');
  expect(rasterize.mock.calls.map(([, numbers]) => numbers)).toEqual([[12], [10, 11], [8, 9]]);
});

it('retains decoded resources when a resize reuses the visible PDF page', async () => {
  const { element, resize, pages } = await mounted();
  const visible = vi.mocked(paint).mock.lastCall?.[1][0];
  if (!visible) throw new Error('Missing fitted cover');
  const cleanup = vi.spyOn(visible.page, 'cleanup');
  rasterize.mockImplementationOnce(async () => [{ ...pages([1])[0], page: visible.page }]);
  element.clientWidth = 390;
  resize();
  await vi.advanceTimersByTimeAsync(100);
  expect(visible.canvas.width).toBe(0);
  expect(cleanup).not.toHaveBeenCalled();
});

it('advances from a slow jump immediately and preserves that destination on resize', async () => {
  const { jump, key, count, pages, element, resize } = await mounted();
  const landing = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers, _area, _density, signal) => {
    await landing.promise;
    signal.throwIfAborted();
    return pages(numbers);
  });
  jump(6);
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(1000);
  landing.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('8–9 / 12');
  expect(visible()).toEqual([8, 9]);
  element.clientWidth = 390;
  resize();
  await vi.advanceTimersByTimeAsync(100);
  expect(count.textContent).toBe('8 / 12');
});

it('ignores a rejected turn from the old cover after jumping to 6 and turning again', async () => {
  vi.useFakeTimers();
  const { jump, key, count, pages } = reader();
  const landing = Promise.withResolvers<void>();
  const old = Promise.withResolvers<void>();
  const next = Promise.withResolvers<void>();
  rasterize.mockImplementation(async (_doc, numbers) => {
    if (numbers[0] === 6) await landing.promise;
    if (numbers[0] === 2) await old.promise;
    if (numbers[0] === 8) await next.promise;
    return pages(numbers);
  });
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  key('ArrowRight');
  jump(6);
  key('ArrowRight');
  landing.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('8–9 / 12');
  expect(visible()).toEqual([1]);
  old.reject(new Error('cancelled old cover turn'));
  await vi.advanceTimersByTimeAsync(0);
  next.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([8, 9]);
});

it('retries a failed uncached turn superseded by zoom', async () => {
  const { jump, key, count } = await mounted();
  jump(6);
  await vi.advanceTimersByTimeAsync(0);
  const load = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(() => load.promise);
  key('ArrowLeft');
  key('+');
  load.reject(new Error('interrupted'));
  await vi.advanceTimersByTimeAsync(0);
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('4–5 / 12');
});

it('aligns fractional page edges to output pixels and keeps the same PDF origin', async () => {
  const { render, element } = await mounted();
  const sheet = vi.mocked(paint).mock.lastCall?.[1][0];
  if (!sheet) throw new Error('Missing cover');
  Object.assign(sheet, { width: 570.625, height: 375.125, canvas: { width: 856, height: 563 } });
  element.width = element.clientWidth = 1875;
  element.height = element.clientHeight = 873;
  render.mockReturnValue({ promise: Promise.resolve(), cancel() {} });
  const [, , zoom] = vi.mocked(gestures).mock.calls[0];
  zoom(2);
  await vi.advanceTimersByTimeAsync(80);
  const { transform, canvas } = render.mock.calls[0][0];
  expect(transform).toEqual([2, 0, 0, 2, 0.875, 0.375]);
  expect([canvas.width, canvas.height]).toEqual([1143, 751]);
  expect(sheet.detail).toMatchObject({ x: -0.4375, y: -0.1875, width: 571.5, height: 375.5 });
});

it('cleans decoded neighbours while keeping their bitmaps and the live PDF data', async () => {
  await mounted();
  const [cover] = await rasterize.mock.results[0].value;
  const warmed = await rasterize.mock.results[1].value;
  expect(cover.page.cleanup).not.toHaveBeenCalled();
  for (const sheet of warmed) {
    expect(sheet.page.cleanup).toHaveBeenCalledOnce();
    expect(sheet.canvas.width).toBe(720);
  }
});

it('cancels a rapid zoom on the old cover when a pending layout lands', async () => {
  const { jump, key, render, pages, count } = await mounted();
  const landing = Promise.withResolvers<void>();
  const stale = Promise.withResolvers<void>();
  const cancel = vi.fn();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await landing.promise;
    return pages(numbers);
  });
  render
    .mockReturnValueOnce({ promise: stale.promise, cancel })
    .mockReturnValue({ promise: Promise.resolve(), cancel() {} });
  jump(6);
  key('+');
  key('+');
  key('+');
  await vi.advanceTimersByTimeAsync(50);
  expect(render).toHaveBeenCalledOnce();
  landing.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(cancel).toHaveBeenCalledOnce();
  expect(count.textContent).toBe('6–7 / 12');
  stale.resolve();
  await vi.advanceTimersByTimeAsync(50);
  expect(render.mock.calls[0][0].canvas.width).toBe(0);
  expect(render).toHaveBeenCalledTimes(3);
});

it('allows a turn from the visible cover after a failed jump', async () => {
  const { jump, key, count, element } = await mounted();
  rasterize.mockRejectedValueOnce(new Error('network error'));
  jump(6);
  await vi.advanceTimersByTimeAsync(0);
  expect(element.hidden).toBe(false);
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('2–3 / 12');
  expect(element.hidden).toBe(true);
});

it.each([
  [1200, '8–9 / 12', '10–11 / 12'],
  [390, '7 / 12', '8 / 12'],
] as const)(
  'retargets a slow %i px resize without dragging the old spread',
  async (width, landed, next) => {
    const { jump, key, count, element, resize, pages } = await mounted();
    jump(6);
    await vi.advanceTimersByTimeAsync(0);
    const pending = Promise.withResolvers<void>();
    rasterize.mockImplementationOnce(async (_doc, numbers, _area, _density, signal) => {
      await pending.promise;
      signal.throwIfAborted();
      return pages(numbers);
    });
    element.clientWidth = width;
    resize();
    await vi.advanceTimersByTimeAsync(100);
    key('ArrowRight');
    const [, , , , drag, finish] = vi.mocked(gestures).mock.calls[0];
    drag(1, { distance: 100, lift: 10, corner: 1 });
    finish(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(count.textContent).toBe(landed);
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(count.textContent).toBe(landed);
    key('ArrowRight');
    await vi.advanceTimersByTimeAsync(0);
    expect(count.textContent).toBe(next);
  },
);

it('accepts turns after a new document supersedes an outstanding jump', async () => {
  const { root, jump, key, count, pages } = await mounted();
  const pending = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await pending.promise;
    return pages(numbers);
  });
  jump(6);
  root.dispatchEvent(new Event('documentchange'));
  await vi.advanceTimersByTimeAsync(0);
  key('ArrowRight');
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('2–3 / 12');
});

function visible() {
  return vi.mocked(paint).mock.lastCall?.[1].map((p) => p.number);
}

it('replaces an unfinished turn on each of four 120 ms Previous presses from End', async () => {
  const { key, count, next } = await mounted();
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  expect(next.disabled).toBe(true);
  let frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => frames.push(tick));
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    const pending = frames;
    frames = [];
    for (const tick of pending) tick(performance.now());
  };
  playTurn.mockClear();
  for (const label of ['10–11', '8–9', '6–7', '4–5']) {
    key('ArrowLeft');
    expect(playTurn).toHaveBeenCalledOnce();
    expect(vi.mocked(paint).mock.lastCall?.[4]?.lift).toBeGreaterThan(0);
    playTurn.mockClear();
    expect(next.disabled).toBe(false);
    expect(count.textContent).toBe(`${label} / 12`);
    await advance(120);
  }
  await advance(880);
  expect(playTurn).not.toHaveBeenCalled();
  expect(visible()).toEqual([4, 5]);
  expect(frames).toHaveLength(0);
});

it('reverses while loading, discards late sheets and keeps the visible bitmap alive', async () => {
  const { key, pages, count, prev } = await mounted();
  const pending = Promise.withResolvers<void>();
  const stale = pages([4, 5]);
  rasterize.mockImplementationOnce(async () => {
    await pending.promise;
    return stale;
  });
  key('ArrowRight');
  expect(prev.disabled).toBe(false);
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe('4–5 / 12');
  expect(visible()).toEqual([1]);
  const signal = rasterize.mock.lastCall?.[4];
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  expect(signal.aborted).toBe(true);
  expect(visible()).toEqual([2, 3]);
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(stale[0].canvas.width).toBe(0);
  expect(visible()).toEqual([2, 3]);
});

it('maps a moving pinch centre to the same paper point before sharpening', async () => {
  const { render } = await mounted();
  render.mockReturnValue({ promise: Promise.resolve(), cancel() {} });
  const [, view, zoom] = vi.mocked(gestures).mock.calls[0];
  zoom(2, 130, 50, 30, 10);
  expect(view).toEqual({ zoom: 2, x: -70, y: -30 });
  await vi.advanceTimersByTimeAsync(50);
  expect(render).toHaveBeenCalledOnce();
});

it('keeps idle, blocked ends, canceled drags and layout silent', async () => {
  const { key, resize } = await mounted();
  key('ArrowLeft');
  key('Home');
  const [, , , , drag, finish] = vi.mocked(gestures).mock.calls[0];
  drag(1, { distance: 10, lift: 0, corner: 1 });
  await vi.advanceTimersByTimeAsync(0);
  finish(false);
  resize();
  await vi.advanceTimersByTimeAsync(100);
  expect(playTurn).not.toHaveBeenCalled();
  drag(1, { distance: 200, lift: 0, corner: 1 });
  finish(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(playTurn).toHaveBeenCalledOnce();
  key('End');
  key('ArrowRight');
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  expect(playTurn).toHaveBeenCalledTimes(2);
});

it('cuts to the previous destination then curls back on a mid-turn reversal', async () => {
  const { key, count, next } = await mounted();
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => {
    frame = tick;
  });
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  frame(performance.now() + 120);
  key('ArrowLeft');
  expect(visible()).toEqual([10, 11]);
  await vi.advanceTimersByTimeAsync(0);
  frame(performance.now() + 120);
  const stale = frame;
  key('ArrowRight');
  expect(visible()).toEqual([8, 9]);
  expect(count.textContent).toBe('10–11 / 12');
  expect(next.disabled).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  stale(performance.now() + 1000);
  expect(visible()).toEqual([8, 9]);
  frame(performance.now() + 1000);
  expect(visible()).toEqual([10, 11]);
});

it('skips obsolete raster requests within a single frame while a turn is pending', async () => {
  const { key } = await mounted();
  for (let i = 0; i < 4; ++i) key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([8, 9]);
  expect(rasterize.mock.calls.map(([, numbers]) => numbers)).toEqual([
    [1],
    [2, 3],
    [8, 9],
    [10, 11],
  ]);
});

it('lifts real paper on the first cold frame, then continues without resetting the curl', async () => {
  const { key, jump, pages } = await mounted();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  const pending = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await pending.promise;
    return pages(numbers);
  });
  let frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => frames.push(tick));
  const advance = (ms: number) => {
    const current = frames;
    frames = [];
    for (const tick of current) tick(performance.now() + ms);
    return vi.mocked(paint).mock.lastCall?.[4];
  };
  key('ArrowLeft');
  const first = advance(16)?.progress;
  expect(first).toBeGreaterThan(0);
  expect(visible()).toEqual([8, 9]);
  const waiting = advance(240)?.progress;
  expect(waiting).toBeGreaterThan(first ?? 0);
  expect(visible()).toEqual([8, 9]);
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  const moving = advance(16);
  expect(moving?.progress).toBeGreaterThanOrEqual(waiting ?? 0);
  expect(moving?.next.map((page) => page.number)).toEqual([6, 7]);
  advance(900);
  expect(visible()).toEqual([6, 7]);
});

it('reuses previously displayed artwork across jumps, without a second PDF render', async () => {
  const { key, jump } = await mounted();
  jump(4);
  await vi.advanceTimersByTimeAsync(0);
  const red = vi.mocked(paint).mock.lastCall?.[1];
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 4; i++) {
    key('ArrowLeft');
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(visible()).toEqual([4, 5]);
  expect(vi.mocked(paint).mock.lastCall?.[1]).toBe(red);
  expect(rasterize.mock.calls.filter(([, ns]) => ns[0] === 4)).toHaveLength(1);
});

it('releases the least recently shown bitmaps when the history pixel budget is full', async () => {
  const { jump } = await mounted();
  const shown = [];
  for (const n of [2, 4, 6, 8, 10, 12]) {
    jump(n);
    await vi.advanceTimersByTimeAsync(0);
    const spread = vi.mocked(paint).mock.lastCall?.[1] ?? [];
    for (const page of spread) Object.assign(page.canvas, { width: 2000, height: 2000 });
    shown.push(spread);
  }
  expect(shown[0][0].canvas.width).toBe(0);
  expect(shown[3][0].canvas.width).toBe(2000);
});

it('keeps history on a same-size resize notification', async () => {
  const { jump, resize } = await mounted();
  jump(4);
  await vi.advanceTimersByTimeAsync(0);
  const before = rasterize.mock.calls.length;
  resize();
  await vi.advanceTimersByTimeAsync(120);
  expect(rasterize).toHaveBeenCalledTimes(before);
});

it('a stray pointer cancellation cannot drop a committed cold keyboard turn', async () => {
  const { jump, pages, key } = await mounted();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  const pending = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await pending.promise;
    return pages(numbers);
  });
  key('ArrowLeft');
  const [, , , , , finish] = vi.mocked(gestures).mock.calls[0];
  finish(false);
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([6, 7]);
});

it('settles promptly after a 2.3 second PDF decode', async () => {
  const { jump, key, pages } = await mounted();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  const pending = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await pending.promise;
    return pages(numbers);
  });
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => {
    frame = tick;
  });
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(2300);
  frame(performance.now());
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  frame(performance.now() + 120);
  expect(vi.mocked(paint).mock.lastCall?.[4]?.progress).toBeGreaterThan(0.5);
  frame(performance.now() + 250);
  expect(visible()).toEqual([6, 7]);
});

it('flips contact-sheet artwork immediately, then replaces it with the correct raw PDF', async () => {
  const { key, jump, pages, render } = await mountedWithSheet();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  const raw = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await raw.promise;
    return pages(numbers);
  });
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([6, 7]);
  const thumbnail = vi.mocked(paint).mock.lastCall?.[1][0];
  const small = thumbnail?.canvas;
  expect(small?.height).toBe(512);
  render.mockReturnValue({ promise: Promise.resolve(), cancel() {} });
  key('+');
  key('+');
  await vi.advanceTimersByTimeAsync(50);
  expect(render).toHaveBeenCalled();
  const sharp = thumbnail?.detail?.canvas;
  expect(sharp?.width).toBeGreaterThan(0);
  raw.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([6, 7]);
  expect(vi.mocked(paint).mock.lastCall?.[1][0].canvas.height).toBe(1035);
  expect(small?.width).toBe(0);
  expect(vi.mocked(gestures).mock.calls[0][1].zoom).toBe(2);
  expect(vi.mocked(paint).mock.lastCall?.[1][0].detail?.canvas).toBe(sharp);
  expect(sharp?.width).toBeGreaterThan(0);
});

async function mountedWithSheet() {
  vi.useFakeTimers();
  const fixture = reader();
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1536;
      naturalHeight = 1536;
      async decode() {}
    },
  );
  const create = document.createElement;
  vi.spyOn(document, 'createElement').mockImplementation((name: string) =>
    name === 'canvas'
      ? ({
          getContext: () => ({ drawImage: vi.fn() }),
        } as unknown as HTMLCanvasElement)
      : create(name),
  );
  getPage.mockImplementation(async (n) => ({
    ...fixture.pages([n])[0].page,
    pageNumber: n,
    getViewport: () => ({ width: 480, height: 690 }),
  }));
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  return fixture;
}

it('turns through cold contact-sheet spreads without decoding abandoned pages', async () => {
  const { key } = await mountedWithSheet();
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  let frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => frames.push(tick));
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    const pending = frames;
    frames = [];
    for (const tick of pending) tick(performance.now());
  };
  rasterize.mockClear();
  for (const n of [10, 8, 6, 4]) {
    key('ArrowLeft');
    await advance(120);
    const current = vi.mocked(paint).mock.lastCall?.[4];
    expect(current?.progress).toBeGreaterThan(0);
    expect(current?.next[0].number).toBe(n);
  }
  await advance(180);
  await vi.advanceTimersByTimeAsync(0);
  expect(rasterize.mock.calls.map(([, numbers]) => numbers)).toEqual([[4, 5]]);
  await advance(700);
  expect(visible()).toEqual([4, 5]);
});

it('never puts a late raw spread over a new destination after a preview has landed', async () => {
  const { key, jump, pages } = await mountedWithSheet();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  const raw = Promise.withResolvers<void>();
  const abandoned = pages([6, 7]);
  rasterize.mockImplementationOnce(async () => {
    await raw.promise;
    return abandoned;
  });
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  const thumbnail = vi.mocked(paint).mock.lastCall?.[1][0];
  expect(thumbnail?.preview).toBe(true);
  key('Home');
  await vi.advanceTimersByTimeAsync(0);
  raw.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([1]);
  expect(thumbnail?.canvas.width).toBe(0);
  expect(abandoned[0].canvas.width).toBe(0);
});

it('finishes a preview when two fingers touch and lift without moving', async () => {
  const { key, jump, element } = await mountedWithSheet();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  rasterize.mockClear();
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  const cancel = vi.mocked(gestures).mock.calls[0][6];
  cancel();
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([6, 7]);
  expect(vi.mocked(paint).mock.lastCall?.[1][0].preview).toBeFalsy();
  expect(element.pageLabel).toBe('Pages 6–7 / 12');
  expect(rasterize.mock.calls[0][1]).toEqual([6, 7]);
});

it('reports the visible canvas pages when zoom interrupts a loaded turn', async () => {
  const { key, element } = await mounted();
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  key('+');
  expect(visible()).toEqual([2, 3]);
  expect(element.pageLabel).toBe('Pages 2–3 / 12');
});

it('warms the next spread in the travel direction after a slow landing', async () => {
  const { jump, key, pages } = await mountedWithSheet();
  jump(8);
  await vi.advanceTimersByTimeAsync(0);
  rasterize.mockClear();
  const pending = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await pending.promise;
    return pages(numbers);
  });
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([6, 7]);
  expect(rasterize).toHaveBeenCalledOnce();
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(rasterize.mock.calls.map(([, ns]) => ns)).toEqual([
    [6, 7],
    [4, 5],
  ]);
});

it('draws a small lift immediately on input, preserving the normal 860 ms turn', async () => {
  const { key } = await mounted();
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => {
    frame = tick;
  });
  key('ArrowRight');
  const active = vi.mocked(paint).mock.lastCall?.[4];
  expect(active?.progress).toBeGreaterThan(0);
  expect(active?.progress).toBeLessThan(0.05);
  expect(active?.lift).toBeGreaterThan(0);
  await vi.advanceTimersByTimeAsync(0);
  frame(performance.now() + 850);
  expect(visible()).toEqual([1]);
  frame(performance.now() + 860);
  expect(visible()).toEqual([2, 3]);
});

/** Hovers in the resting spread's own coordinates, and plays frames by hand. */
async function hovering(fixture: Awaited<ReturnType<typeof mounted>>) {
  let frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => frames.push(tick));
  const [, , , , drag, finish, , step, hover] = vi.mocked(gestures).mock.calls[0];
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    const pending = frames;
    frames = [];
    for (const tick of pending) tick(performance.now());
    return pose();
  };
  const at = async (x?: number, y?: number) => {
    hover(x, y);
    await vi.advanceTimersByTimeAsync(0);
  };
  const waiting = () => frames.length;
  vi.mocked(paint).mockClear();
  return { ...fixture, drag, finish, step, at, advance, waiting };
}

function pose() {
  const turn = vi.mocked(paint).mock.lastCall?.[4];
  return turn && { ...turn };
}

it('lifts a corner under the mouse and lays it back, silently and without idle frames', async () => {
  const { at, advance, waiting, count } = await hovering(await mounted());
  const fetched = rasterize.mock.calls.length;
  await at(230, -300);
  await advance(0);
  const early = await advance(130);
  expect(early).toMatchObject({ direction: 1, corner: -1, settle: 0 });
  expect(early?.next.map((p) => p.number)).toEqual([2, 3]);
  const open = await advance(270);
  expect(open?.lift).toBe(30);
  expect(open?.progress).toBe(30 / 960);
  expect(early?.lift).toBeLessThan(30);
  expect(waiting()).toBe(0);
  await at(225, -320);
  expect(waiting()).toBe(0);
  await at();
  await advance(0);
  expect((await advance(120))?.lift).toBeLessThan(30 * 0.4);
  expect(await advance(280)).toBeUndefined();
  expect(waiting()).toBe(0);
  expect(count.textContent).toBe('1 / 12');
  expect(playTurn).not.toHaveBeenCalled();
  expect(rasterize).toHaveBeenCalledTimes(fetched);
});

it('reverses a corner from where it is, on one frame loop', async () => {
  const { at, advance, waiting } = await hovering(await mounted());
  await at(230, 330);
  const before = await advance(100);
  await at();
  await at(230, 330);
  await at();
  expect(await advance(0)).toMatchObject({ progress: before?.progress, lift: before?.lift });
  expect(waiting()).toBe(1);
  expect((await advance(16))?.lift).toBeLessThan(before?.lift ?? 0);
  await advance(400);
  expect(waiting()).toBe(0);
});

it('switches straight to another corner without waiting for the first to close', async () => {
  const { at, advance, waiting } = await hovering(await mounted());
  await at(230, -300);
  await advance(400);
  await at(230, 300);
  // The old curl is already off the canvas, before the first frame of the new one.
  expect(pose()).toBeUndefined();
  expect(waiting()).toBe(1);
  expect(await advance(16)).toMatchObject({ corner: 1 });
  expect(pose()?.lift).toBeGreaterThan(0);
  // The same holds while the first corner is still easing shut.
  await at();
  await advance(50);
  await at(230, -300);
  expect(pose()).toBeUndefined();
  await advance(400);
  expect(pose()).toMatchObject({ corner: -1, lift: 30 });
  expect(waiting()).toBe(0);
});

it('clears the old corner while the other side is still loading', async () => {
  const { jump, ...fixture } = await mounted();
  jump(6);
  await vi.advanceTimersByTimeAsync(0);
  const { at, advance, waiting } = await hovering({ jump, ...fixture });
  await at(470, -300);
  await advance(400);
  const slow = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await slow.promise;
    return fixture.pages(numbers);
  });
  await at(-470, -300);
  expect(pose()).toBeUndefined();
  expect(waiting()).toBe(0);
  slow.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await advance(400)).toMatchObject({ direction: -1, corner: -1, lift: 30 });
});

it('eases shut over a corner that cannot turn', async () => {
  const { at, advance, waiting } = await hovering(await mounted());
  await at(230, -300);
  await advance(400);
  await at(-230, -300);
  const closing = await advance(100);
  expect(closing).toMatchObject({ direction: 1, corner: -1 });
  expect(closing?.lift).toBeGreaterThan(0);
  expect(closing?.lift).toBeLessThan(30);
  expect(await advance(300)).toBeUndefined();
  expect(waiting()).toBe(0);
});

it.each([
  ['click', -300],
  ['ArrowRight', 300],
] as const)('hands the lifted corner to a %s without a jump', async (input, y) => {
  const { at, advance, step, key, count } = await hovering(await mounted());
  await at(230, y);
  const lifted = await advance(400);
  vi.mocked(paint).mockClear();
  if (input === 'click') step(1);
  else key(input);
  await vi.advanceTimersByTimeAsync(0);
  // The first frame continues from the hover pose, with the same sheets.
  const first = await advance(0);
  expect(first).toMatchObject({ corner: Math.sign(y), progress: lifted?.progress });
  expect(first?.lift).toBeCloseTo(30);
  expect(first?.next).toBe(lifted?.next);
  const next = await advance(16);
  expect(next?.progress).toBeGreaterThan(first?.progress ?? 1);
  // No more than the pickup of an ordinary turn moves in one frame.
  expect(next?.lift).toBeGreaterThanOrEqual(30);
  expect(next?.lift).toBeLessThan(45);
  expect(playTurn).toHaveBeenCalledOnce();
  await advance(900);
  expect(visible()).toEqual([2, 3]);
  expect(count.textContent).toBe('2–3 / 12');
});

it('keeps a lifted corner in the hand through a drag, then settles it if cancelled', async () => {
  const { at, advance, drag, finish, waiting, count } = await hovering(await mounted());
  await at(230, -300);
  await advance(400);
  drag(1, { distance: 7, lift: 2, corner: -1 });
  expect(pose()).toMatchObject({ corner: -1, lift: 32, progress: 37 / 960 });
  drag(1, { distance: 100, lift: 2, corner: -1 });
  expect(pose()?.progress).toBe(130 / 960);
  finish(false);
  await advance(1000);
  expect(pose()).toBeUndefined();
  expect(waiting()).toBe(0);
  expect(count.textContent).toBe('1 / 12');
  // The next drag starts from flat paper again.
  drag(1, { distance: 96, lift: 0, corner: 1 });
  await vi.advanceTimersByTimeAsync(0);
  expect(pose()?.progress).toBe(0.1);
});

it('leaves blocked, zoomed, sliding and turning books alone', async () => {
  const { at, waiting, root, key } = await hovering(await mounted());
  await at(-230, -300);
  await at(0, -330);
  await at(230, 0);
  Object.assign(root.dataset, { effect: 'slide' });
  await at(230, -300);
  Object.assign(root.dataset, { effect: 'flip' });
  key('+');
  await at(230, -300);
  key('0');
  expect(waiting()).toBe(0);
  key('ArrowRight');
  await vi.advanceTimersByTimeAsync(0);
  const turning = waiting();
  await at(230, -300);
  expect(waiting()).toBe(turning);
  expect(pose()?.corner).toBe(1);
});

it('drops the corner when the opposite key, a jump or zoom takes over', async () => {
  const { jump, ...fixture } = await mounted();
  jump(6);
  await vi.advanceTimersByTimeAsync(0);
  const { at, advance, key } = await hovering({ jump, ...fixture });
  await at(470, -300);
  await advance(400);
  key('+');
  expect(pose()).toBeUndefined();
  key('0');
  await at(470, -300);
  await advance(400);
  key('ArrowLeft');
  await vi.advanceTimersByTimeAsync(0);
  expect(await advance(100)).toMatchObject({ direction: -1, corner: 1 });
  jump(1);
  await vi.advanceTimersByTimeAsync(0);
  await advance(1000);
  expect(visible()).toEqual([1]);
  expect(pose()).toBeUndefined();
});

it.each(['wrong-way drag', 'pinch', 'jump', 'resize'])(
  'wipes a lifted corner at once when a %s takes over before its pages load',
  async (action) => {
    const { jump, element, resize, ...fixture } = await mounted();
    jump(6);
    await vi.advanceTimersByTimeAsync(0);
    const { at, advance, drag, finish } = await hovering({ jump, element, resize, ...fixture });
    await at(470, 300);
    expect((await advance(400))?.lift).toBe(30);
    const slow = Promise.withResolvers<void>();
    rasterize.mockImplementation(async (_doc, numbers) => {
      await slow.promise;
      return fixture.pages(numbers);
    });
    if (action === 'wrong-way drag') drag(-1, { distance: 20, lift: 0, corner: 1 });
    else if (action === 'pinch') vi.mocked(gestures).mock.calls[0][6]();
    else if (action === 'jump') jump(1);
    else {
      element.clientWidth = 1300;
      resize();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(pose()).toBeUndefined();
    expect(visible()).toEqual([6, 7]);
    finish(false);
    await at();
    await advance(3000);
    expect(pose()).toBeUndefined();
    slow.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(pose()).toBeUndefined();
  },
);

it.each([false, true])(
  'starts the next turn afresh after a blocked drag (corner lifted: %s)',
  async (lifted) => {
    const { at, advance, drag, finish, key } = await hovering(await mounted());
    if (lifted) {
      await at(230, 300);
      await advance(400);
    }
    drag(-1, { distance: 230, lift: 40, corner: 1 });
    finish(false);
    key('ArrowRight');
    await vi.advanceTimersByTimeAsync(0);
    const first = await advance(0);
    expect(first?.progress).toBeGreaterThan(0);
    expect(first?.progress).toBeLessThan(0.05);
    // An automatic turn takes its full time. A released drag would land sooner.
    await advance(700);
    expect(visible()).toEqual([1]);
    await advance(160);
    expect(visible()).toEqual([2, 3]);
  },
);

it('loads a cold reverse once and does not retry a failure under a moving mouse', async () => {
  const { jump, ...fixture } = await mounted();
  jump(6);
  await vi.advanceTimersByTimeAsync(0);
  const { at, advance, waiting } = await hovering({ jump, ...fixture });
  rasterize.mockClear();
  rasterize.mockRejectedValueOnce(new Error('offline'));
  await at(-470, 300);
  await at(-471, 301);
  await at(-472, 302);
  expect(rasterize).toHaveBeenCalledOnce();
  expect(waiting()).toBe(0);
  expect(fixture.element.hidden).toBe(true);
  const slow = Promise.withResolvers<void>();
  rasterize.mockImplementationOnce(async (_doc, numbers) => {
    await slow.promise;
    return fixture.pages(numbers);
  });
  await at();
  await at(-470, 300);
  await at();
  await at(-470, 300);
  slow.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect((await advance(400))?.next.map((p) => p.number)).toEqual([4, 5]);
  expect(rasterize).toHaveBeenCalledTimes(2);
});

it('uses contact-sheet artwork for a cold reverse and frees it afterwards', async () => {
  const { jump, ...fixture } = await mountedWithSheet();
  jump(6);
  await vi.advanceTimersByTimeAsync(0);
  const { at, advance } = await hovering({ jump, ...fixture });
  rasterize.mockClear();
  await at(-470, -300);
  const [sheet] = (await advance(400))?.next ?? [];
  expect(sheet).toMatchObject({ number: 4, preview: true });
  await at();
  await advance(400);
  expect(sheet.canvas.width).toBe(0);
  expect(rasterize).not.toHaveBeenCalled();
});

it('opens the selected right page, keeps it through rotation and copies its exact link', async () => {
  vi.useFakeTimers();
  const { location, replaceState, copy, status, writeText, element, resize, jump } =
    reader('?via=home&page=7#issue');
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  expect(rasterize.mock.calls[0][1]).toEqual([6, 7]);
  expect(replaceState).not.toHaveBeenCalled();
  expect(copy.disabled).toBe(false);
  expect(copy.setAttribute).toHaveBeenCalledWith('aria-label', 'Copy link to page 7');
  copy.dispatchEvent(new Event('click'));
  await vi.advanceTimersByTimeAsync(0);
  expect(writeText).toHaveBeenCalledWith(location.href);
  expect(status.textContent).toBe('Link to page 7 copied.');
  element.clientWidth = 390;
  resize();
  await vi.advanceTimersByTimeAsync(100);
  expect(visible()).toEqual([7]);
  element.clientWidth = 1200;
  resize();
  await vi.advanceTimersByTimeAsync(2500);
  expect(status.textContent).toBe('');
  expect(visible()).toEqual([6, 7]);
  expect(replaceState).not.toHaveBeenCalled();
  jump(6);
  expect(replaceState).toHaveBeenCalledWith(
    { id: 1 },
    '',
    'https://example.org/print/issue?via=home&page=6#issue',
  );
});

it.each([
  ['0', 1],
  ['-5', 1],
  ['3.9', 1],
  ['4abc', 1],
  ['99', 12],
  ['7&page=2', 7],
] as const)('normalizes page=%s against the actual PDF length', async (value, expected) => {
  vi.useFakeTimers();
  const { location } = reader(`?page=${value}`);
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toContain(expected);
  expect(location.search).toBe(`?page=${expected}`);
});

it('only replaces the address on landing and keeps it through a failed jump', async () => {
  const { key, jump, advance, location, replaceState } = await hovering(await mounted());
  key('ArrowRight');
  await advance(400);
  expect(replaceState).not.toHaveBeenCalled();
  await advance(600);
  expect(location.search).toBe('?page=2');
  key('End');
  await advance(0);
  expect(location.search).toBe('?page=12');
  key('ArrowLeft');
  await advance(900);
  expect(location.search).toBe('?page=11');
  key('Home');
  await advance(0);
  expect(location.search).toBe('?page=1');
  rasterize.mockRejectedValueOnce(new Error('offline'));
  jump(7);
  await advance(0);
  expect(location.search).toBe('?page=1');
  expect(replaceState).toHaveBeenCalledTimes(4);
});

it('offers a selected link for manual copying and leaves its keys alone', async () => {
  const { key, copy, writeText, field, fallback, count, replaceState } = await mounted();
  replaceState.mockImplementationOnce(() => {
    throw new Error('throttled');
  });
  key('End');
  await vi.advanceTimersByTimeAsync(0);
  writeText.mockRejectedValueOnce(new Error('denied'));
  copy.dispatchEvent(new Event('click'));
  await vi.advanceTimersByTimeAsync(0);
  expect(fallback.open).toBe(true);
  expect(field.value).toBe('https://example.org/print/issue?page=12');
  expect(field.select).toHaveBeenCalledOnce();
  key('Home');
  expect(count.textContent).toBe('12 / 12');
});

it('never reads, replaces or copies a page link in editor previews', async () => {
  vi.useFakeTimers();
  const { jump, replaceState, writeText, copy } = reader('?page=7', true);
  await import('./index');
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([1]);
  jump(4);
  await vi.advanceTimersByTimeAsync(0);
  expect(visible()).toEqual([4, 5]);
  copy.dispatchEvent(new Event('click'));
  expect(writeText).not.toHaveBeenCalled();
  expect(replaceState).not.toHaveBeenCalled();
});
