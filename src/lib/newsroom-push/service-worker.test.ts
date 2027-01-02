import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../../public/newsroom-sw.js', import.meta.url), 'utf8');
const origin = 'https://example.test';
function worker(existing?: string) {
  const shown = vi.fn(async (_title: string, _options: NotificationOptions) => {});
  const open = vi.fn(async (_href: string) => {});
  const focus = vi.fn(async () => {});
  const events = new Map<string, (event: unknown) => void>();
  const self = {
    location: { origin },
    registration: { showNotification: shown },
    clients: {
      openWindow: open,
      matchAll: async () => (existing ? [{ url: origin + existing, focus }] : []),
    },
    addEventListener: (name: string, handle: (event: unknown) => void) => events.set(name, handle),
  };
  runInNewContext(source, { self, URL });
  async function emit(type: string, extra: object) {
    const work: Promise<unknown>[] = [];
    events.get(type)?.({ ...extra, waitUntil: (job: Promise<unknown>) => work.push(job) });
    await Promise.all(work);
  }
  async function receive(payload: object) {
    await emit('push', { data: { json: () => payload } });
    const [title, options] = shown.mock.calls[0];
    await emit('notificationclick', { notification: { data: options.data, close: () => {} } });
    return { title, options };
  }
  return { receive, events, open, focus };
}
describe('installed newsroom', () => {
  it('keeps a locked or signed-out phone free of private previews and opens only a protected ticket URL', async () => {
    const sw = worker('/admin?view=plan&project=8');
    const { title, options } = await sw.receive({
      id: 19,
      kind: 'mention',
      ticketId: 23,
      person: 'Private sender',
      text: 'Private editorial note',
      url: 'https://elsewhere.example',
    });
    expect(title).toBe('An Lantawan Newsroom');
    expect(options.body).toBe('Open your inbox to see the update.');
    expect(JSON.stringify(options)).not.toMatch(/Private|elsewhere|mention/);
    expect(options.tag).toBe('newsroom-19');
    expect(sw.events.has('fetch')).toBe(false);
    expect(sw.open).toHaveBeenCalledWith(`${origin}/admin?view=inbox&ticket=23`);
    expect(sw.focus).not.toHaveBeenCalled();
  });
  it('focuses the matching inbox window and ignores arbitrary click targets', async () => {
    const sw = worker('/admin?view=inbox');
    await sw.receive({ ticketId: '//elsewhere.example/', url: 'https://elsewhere.example' });
    expect(sw.focus).toHaveBeenCalledOnce();
    expect(sw.open).not.toHaveBeenCalled();
  });
  it('links grouped assignments to For you and tests to the inbox', async () => {
    const sw = worker();
    await sw.receive({ id: 2, kind: 'assignment', ticketId: null });
    expect(sw.open).toHaveBeenCalledWith(`${origin}/admin`);
    const check = worker();
    await check.receive({ id: 0, kind: 'test', ticketId: null });
    expect(check.open).toHaveBeenCalledWith(`${origin}/admin?view=inbox`);
  });
});
