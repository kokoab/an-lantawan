import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../db/test-db';
import { createSender, type Device } from './push';
import { manageDevice } from './subscriptions';

const endpoint = 'https://web.push.apple.com/test';
let fixture: ReturnType<typeof testDb>;
let keys: Device;
const send = vi.fn(async () => 201);
async function pair() {
  const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const raw = await crypto.subtle.exportKey('raw', key.publicKey);
  const jwk = await crypto.subtle.exportKey('jwk', key.privateKey);
  return { publicKey: Buffer.from(raw).toString('base64url'), privateKey: jwk.d };
}
beforeEach(async () => {
  fixture = testDb();
  fixture.sqlite.exec(
    "INSERT INTO editors(id,name,email) VALUES(401,'Test','a@example.test'),(402,'Other','b@example.test')",
  );
  keys = {
    endpoint,
    p256dh: (await pair()).publicKey,
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),
  };
  send.mockReset().mockResolvedValue(201);
});
afterEach(() => {
  fixture.sqlite.close();
  vi.unstubAllGlobals();
});
function action(
  person: number,
  action: string,
  fields: Record<string, unknown> = { endpoint },
  configured = true,
) {
  const body = JSON.stringify({ ...fields, action });
  const request = new Request('https://example.test/api/admin/newsroom/subscriptions', {
    method: 'POST',
    body,
    headers: { 'Content-Length': String(body.length) },
  });
  return manageDevice(
    fixture.db.$client,
    person,
    request,
    configured ? send : null,
    action === 'test',
  );
}
describe('device management', () => {
  it('does not allow another editor to claim, test or remove this subscription', async () => {
    expect((await action(401, 'subscribe', keys)).status).toBe(200);
    expect((await action(402, 'subscribe', keys)).status).toBe(409);
    expect((await action(402, 'test')).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
    await action(402, 'unsubscribe');
    expect(await (await action(401, 'status')).json()).toEqual({
      ok: true,
      count: 1,
      subscribed: true,
    });
    expect((await action(401, 'test')).status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
    await action(401, 'unsubscribe');
    expect((await action(401, 'test')).status).toBe(404);
  });
  it('rejects malformed keys and disables registration without credentials', async () => {
    expect((await action(401, 'subscribe', { ...keys, p256dh: 'B'.repeat(87) })).status).toBe(400);
    expect((await action(401, 'subscribe', keys, false)).status).toBe(503);
  });
  it('caps and clears subscriptions per account, while allowing refresh', async () => {
    for (const suffix of ['', '2', '3'])
      expect(
        (await action(401, 'subscribe', { ...keys, endpoint: endpoint + suffix })).status,
      ).toBe(200);
    expect((await action(401, 'subscribe', { ...keys, endpoint: `${endpoint}4` })).status).toBe(
      409,
    );
    expect((await action(401, 'subscribe', keys)).status).toBe(200);
    await action(401, 'clear');
    expect(await (await action(401, 'status')).json()).toEqual({
      ok: true,
      count: 0,
      subscribed: false,
    });
  });
  it('encrypts with VAPID, disallows redirects and rejects unsafe database records before fetch', async () => {
    const fetchBoundary = vi.fn(
      async (_url: string, _options: RequestInit) => new Response(null, { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchBoundary);
    const key = await pair();
    const deliver = createSender({
      VAPID_PUBLIC_KEY: key.publicKey,
      VAPID_PRIVATE_KEY: key.privateKey,
      VAPID_SUBJECT: 'mailto:owner@example.test',
    });
    const message = { id: 1, ticketId: 22, kind: 'mention' };
    expect(await deliver?.({ ...keys, endpoint: 'https://localhost/private' }, message)).toBe(410);
    expect(fetchBoundary).not.toHaveBeenCalled();
    expect(await deliver?.(keys, message)).toBe(201);
    const [destination, options] = fetchBoundary.mock.calls[0];
    expect(destination).toEqual(endpoint);
    expect(options.redirect).toBe('error');
    const headers = new Headers(options.headers);
    expect(headers.get('authorization')?.startsWith('vapid ')).toBe(true);
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('topic')).toBe('newsroom-1');
  });
});
