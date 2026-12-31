import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testDb } from '../db/test-db';

const state = vi.hoisted(() => ({ db: null as unknown, allowed: true }));

vi.mock('cloudflare:workers', () => ({
  env: {
    SUMAT_LIMITER: { limit: async () => ({ success: state.allowed }) },
    TURNSTILE_SECRET: undefined,
  },
}));
vi.mock('../db/client', () => ({
  get db() {
    return state.db;
  },
}));

const { POST } = await import('../pages/api/sumat');

const send = (body: unknown) =>
  POST({
    request: new Request('https://example.test/api/sumat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  } as Parameters<typeof POST>[0]);

const message = {
  message: 'Please fix the library aircon',
  identity: 'anonymous',
  elapsedMs: 9000,
};

describe('POST /api/sumat', () => {
  let sqlite: ReturnType<typeof testDb>['sqlite'];
  beforeEach(() => {
    const ctx = testDb();
    sqlite = ctx.sqlite;
    state.db = ctx.db;
    state.allowed = true;
  });

  it('saves the message and answers only that it worked', async () => {
    const res = await send(message);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sqlite.prepare('select count(*) as n from sumat_messages').get()).toEqual({ n: 1 });
  });

  it('answers a bot’s hidden-field submission the same way, and stores nothing', async () => {
    const res = await send({ ...message, website: 'spam.example' });
    expect(await res.json()).toEqual({ ok: true });
    expect(sqlite.prepare('select count(*) as n from sumat_messages').get()).toEqual({ n: 0 });
  });

  it('turns a visitor over the limit away before saving anything', async () => {
    state.allowed = false;
    const res = await send(message);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false, error: 'busy' });
    expect(sqlite.prepare('select count(*) as n from sumat_messages').get()).toEqual({ n: 0 });
  });

  it('says it is closed, and saves nothing, when no prompt is open', async () => {
    sqlite.exec('update sumat_prompts set closes_at = 1');
    const res = await send(message);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: 'closed' });
  });
});
