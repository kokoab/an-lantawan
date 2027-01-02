import { z } from 'zod';
import { device, endpoint, type Sender } from './push';

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), endpoint: endpoint.nullable() }),
  device.extend({ action: z.literal('subscribe') }),
  z.object({ action: z.literal('unsubscribe'), endpoint }),
  z.object({ action: z.literal('clear') }),
  z.object({ action: z.literal('test'), endpoint }),
]);
export const reject = (message: string, status = 400) =>
  Response.json({ ok: false, message }, { status });
const success = (fields: Record<string, unknown> = {}) => Response.json({ ok: true, ...fields });
const disconnected = () => reject('Push is not configured. You can still use your inbox.', 503);
export async function manageDevice(
  db: D1Database,
  person: number,
  request: Request,
  send: Sender | null,
  test = false,
) {
  const length = Number(request.headers.get('content-length'));
  if (!Number.isSafeInteger(length) || length <= 0 || length > 4096)
    return reject('Invalid device details.', 413);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.action === 'test') !== test)
    return reject('Check this device and try again.');
  const data = parsed.data;
  if (data.action === 'clear') {
    await db.prepare('DELETE FROM newsroom_subscriptions WHERE person_id=?').bind(person).run();
    return success();
  }
  if (data.action === 'unsubscribe') {
    await db
      .prepare('DELETE FROM newsroom_subscriptions WHERE person_id=? AND endpoint=?')
      .bind(person, data.endpoint)
      .run();
    return success();
  }
  if (data.action === 'subscribe') {
    if (!send) return disconnected();
    try {
      await crypto.subtle.importKey(
        'raw',
        Uint8Array.from(atob(data.p256dh.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
          c.charCodeAt(0),
        ),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      );
    } catch {
      return reject('This browser returned an invalid subscription. Remove it and retry.');
    }
    const result = await db
      .prepare(`INSERT INTO newsroom_subscriptions(person_id,endpoint,auth,p256dh,updated_at)
   SELECT ?1,?2,?3,?4,?5 WHERE (SELECT count(*) FROM newsroom_subscriptions WHERE person_id=?1)<3
   OR EXISTS(SELECT 1 FROM newsroom_subscriptions WHERE person_id=?1 AND endpoint=?2)
   ON CONFLICT(endpoint) DO UPDATE SET auth=excluded.auth,p256dh=excluded.p256dh,updated_at=excluded.updated_at
   WHERE newsroom_subscriptions.person_id=excluded.person_id`)
      .bind(person, data.endpoint, data.auth, data.p256dh, new Date().toISOString())
      .run();
    return result.meta.changes
      ? success()
      : reject(
          'Remove an old subscription or disconnect this browser from the previous account first.',
          409,
        );
  }
  const { results } = await db
    .prepare('SELECT id,endpoint,auth,p256dh FROM newsroom_subscriptions WHERE person_id=? LIMIT 3')
    .bind(person)
    .all<{ id: number; endpoint: string; auth: string; p256dh: string }>();
  const current = results.find((row) => row.endpoint === data.endpoint);
  if (data.action === 'status') return success({ subscribed: !!current, count: results.length });
  if (!current) return reject('Enable notifications on this device first.', 404);
  if (!send) return disconnected();
  const status = await send(current, { id: 0, kind: 'test', ticketId: null }).catch(() => 503);
  if (status === 410 || status === 404) {
    await db
      .prepare('DELETE FROM newsroom_subscriptions WHERE person_id=? AND id=?')
      .bind(person, current.id)
      .run();
    return reject('This subscription expired. Turn on notifications again.', 410);
  }
  return status >= 200 && status < 300
    ? success()
    : reject('The push service could not accept this test. Try again later.', 502);
}
