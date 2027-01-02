import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  sheets: [] as {
    signal: AbortSignal;
    finish: (b: Blob | null) => void;
    fail: (e: Error) => void;
  }[],
}));
vi.mock('./reader/pdf', () => ({ inspectPdf: async () => 4 }));
vi.mock('./print-zoom', () => ({
  async createZoomPages(
    _: File,
    signal: AbortSignal,
    save: (n: number, body: Blob, tiles: number[], hd: boolean) => Promise<void>,
  ) {
    for (let n = 1; n <= 4; n++) {
      signal.throwIfAborted();
      await save(n, new Blob(['zoom']), [n, n + 1], false);
      await save(n, new Blob(['detail']), [n + 10], true);
    }
  },
}));
vi.mock('./print-previews', () => ({
  createPrintPreviews: (_: File, signal: AbortSignal) =>
    new Promise<Blob | null>((finish, fail) => state.sheets.push({ signal, finish, fail })).then(
      (sheet) =>
        sheet && {
          sheet,
          pages: Array.from({ length: 4 }, () => ({
            image: new Blob(['page'], { type: 'image/webp' }),
            width: 600,
            height: 900,
          })),
        },
    ),
}));

/** Just the parts of an element the uploader touches. */
class Element extends EventTarget {
  hidden = false;
  disabled = false;
  value: string | number = '';
  textContent = '';
  files: File[] = [];
}
class Upload extends EventTarget {
  static last: Upload;
  upload = new EventTarget();
  status = 200;
  response: unknown;
  constructor() {
    super();
    Upload.last = this;
  }
  open() {}
  send() {}
  abort() {
    this.dispatchEvent(new Event('abort'));
  }
  finish(id: number) {
    this.response = { ok: true, item: { id, bytes: 1, key: 'uploads/issue.pdf' } };
    this.dispatchEvent(new Event('load'));
  }
}

const sent = vi.fn(async (_url: string, _init: RequestInit) => new Response());
let parts: Record<string, Element>;
let submit: Element;
let form: EventTarget;
let dialog: EventTarget;
const requestSubmit = vi.fn();

afterEach(() => vi.useRealTimers());
beforeEach(async () => {
  vi.resetModules();
  sent.mockClear();
  requestSubmit.mockClear();
  state.sheets.length = 0;
  parts = {};
  submit = new Element();
  dialog = new EventTarget();
  form = Object.assign(new EventTarget(), {
    querySelectorAll: () => [submit],
    querySelector: () => null,
    closest: () => dialog,
    requestSubmit,
  });
  const root = Object.assign(new EventTarget(), {
    querySelector(selector: string) {
      parts[selector] ??= new Element();
      return parts[selector];
    },
    closest: () => form,
  });
  vi.stubGlobal('document', {
    querySelectorAll: (selector: string) => (selector === '[data-pdf-upload]' ? [root] : []),
    getElementById: () => null,
  });
  vi.stubGlobal('HTMLDialogElement', class {});
  vi.stubGlobal('XMLHttpRequest', Upload);
  vi.stubGlobal('fetch', sent);
  (await import('./admin-print')).initPrint();
});

async function pick() {
  const before = Upload.last;
  parts['[data-pdf-file]'].files = [new File(['%PDF'], 'issue.pdf')];
  parts['[data-pdf-file]'].dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(Upload.last).not.toBe(before));
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

it('frees the form as soon as the PDF is saved, then sends the previews', async () => {
  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(1));
  expect(submit.disabled).toBe(true);
  Upload.last.finish(7);
  expect(submit.disabled).toBe(false);
  expect(parts['[data-pdf-id]'].value).toBe('7');
  expect(sent).not.toHaveBeenCalled();

  const sheet = new Blob(['jpeg']);
  state.sheets[0].finish(sheet);
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(14));
  expect(sent.mock.calls.map(([url]) => url.split('&').slice(1).join('&') || undefined)).toEqual([
    undefined,
    'page=1',
    'page=2',
    'page=3',
    'page=4',
    'zoom=1',
    'zoom=1&hd=1',
    'zoom=2',
    'zoom=2&hd=1',
    'zoom=3',
    'zoom=3&hd=1',
    'zoom=4',
    'zoom=4&hd=1',
    'index=1',
  ]);
  expect(JSON.parse(await (sent.mock.calls[13][1].body as Blob).text())).toEqual(
    Array.from({ length: 4 }, (_, i) => ({
      width: 600,
      height: 900,
      tiles: [i + 1, i + 2],
      hdTiles: [i + 11],
    })),
  );
  expect(sent.mock.calls[0][0]).toBe('/api/admin/pdf-preview?id=7');
  expect(sent.mock.calls[0][1]).toMatchObject({ method: 'POST', body: sheet });
});

it('keeps the upload when the previews fail or the issue is too long for them', async () => {
  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(1));
  state.sheets[0].fail(new Error('Out of memory'));
  await settle();
  Upload.last.finish(7);
  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(2));
  state.sheets[1].finish(null);
  Upload.last.finish(8);
  await settle();
  expect(parts['[data-pdf-id]'].value).toBe('8');
  expect(submit.disabled).toBe(false);
  expect(sent).not.toHaveBeenCalled();
});

it('stops only the cancelled file’s previews, and the old ones once a new PDF is saved', async () => {
  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(1));
  Upload.last.finish(7);

  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(2));
  parts['[data-pdf-cancel]'].dispatchEvent(new Event('click'));
  expect(state.sheets.map(({ signal }) => signal.aborted)).toEqual([false, true]);
  expect(parts['[data-pdf-id]'].value).toBe('7');

  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(3));
  Upload.last.finish(9);
  expect(state.sheets.map(({ signal }) => signal.aborted)).toEqual([true, true, false]);
});

/** Presses the submit button; true when the page is left to submit the form as usual. */
function press() {
  const event = Object.assign(new Event('submit', { cancelable: true }), { submitter: submit });
  const others = vi.fn();
  form.addEventListener('submit', others, { once: true });
  const usual = form.dispatchEvent(event);
  form.removeEventListener('submit', others);
  expect(others).toHaveBeenCalledTimes(usual ? 1 : 0);
  return usual;
}
async function saveWithPendingPreviews() {
  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(1));
  Upload.last.finish(7);
}

it('holds a save until the previews are sent, then submits once with the same button', async () => {
  await saveWithPendingPreviews();
  expect(press()).toBe(false);
  expect(submit.disabled).toBe(true);
  expect(parts['[data-pdf-status]'].textContent).toMatch(/Preparing pages/);
  expect(requestSubmit).not.toHaveBeenCalled();

  state.sheets[0].finish(new Blob(['jpeg']));
  await vi.waitFor(() => expect(requestSubmit).toHaveBeenCalledExactlyOnceWith(submit));
  expect(sent).toHaveBeenCalledTimes(14);
  expect(submit.disabled).toBe(false);
  expect(parts['[data-pdf-status]'].textContent).toMatch(/optimized/);
  expect(press()).toBe(true);
});

it('saves anyway when the previews fail or stall for 30 seconds', async () => {
  await saveWithPendingPreviews();
  press();
  state.sheets[0].fail(new Error('Out of memory'));
  await vi.waitFor(() => expect(requestSubmit).toHaveBeenCalledOnce());

  await pick();
  await vi.waitFor(() => expect(state.sheets).toHaveLength(2));
  vi.useFakeTimers();
  Upload.last.finish(8);
  press();
  await vi.advanceTimersByTimeAsync(29_900);
  expect(requestSubmit).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(200);
  expect(requestSubmit).toHaveBeenCalledTimes(2);
  expect(state.sheets[1].signal.aborted).toBe(true);
  expect(press()).toBe(true);
});

it('doesn’t save if the dialog is closed during the wait', async () => {
  await saveWithPendingPreviews();
  press();
  dialog.dispatchEvent(new Event('close'));
  state.sheets[0].finish(new Blob(['jpeg']));
  await vi.waitFor(() => expect(submit.disabled).toBe(false));
  expect(requestSubmit).not.toHaveBeenCalled();
});

it('leaves the PDF readable and never activates a partial set of pages', async () => {
  await saveWithPendingPreviews();
  sent
    .mockResolvedValueOnce(new Response())
    .mockResolvedValueOnce(new Response(null, { status: 422 }));
  state.sheets[0].finish(new Blob(['sheet']));
  await vi.waitFor(() =>
    expect(parts['[data-pdf-status]'].textContent).toMatch(/optimization failed/),
  );
  expect(sent.mock.calls.some(([url]) => url.includes('&index='))).toBe(false);
  expect(parts['[data-pdf-id]'].value).toBe('7');
  expect(press()).toBe(true);
});

it('keeps fitted images and advertises only saved zoom packs if conversion stops', async () => {
  await saveWithPendingPreviews();
  for (let i = 0; i < 7; i++) sent.mockResolvedValueOnce(new Response());
  sent.mockResolvedValueOnce(new Response(null, { status: 413 }));
  state.sheets[0].finish(new Blob(['sheet']));
  await vi.waitFor(() => expect(parts['[data-pdf-status]'].textContent).toMatch(/PDF for zoom/));
  const last = sent.mock.calls.at(-1);
  if (!last) throw new Error('Missing index');
  expect(last[0]).toMatch(/index=1$/);
  const index = JSON.parse(await (last[1].body as Blob).text());
  expect(index).toHaveLength(4);
  expect(index.map((page: { tiles?: number[] }) => page.tiles)).toEqual([
    [1, 2],
    undefined,
    undefined,
    undefined,
  ]);
  expect(press()).toBe(true);
});
