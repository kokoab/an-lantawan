import { buildPushPayload } from '@block65/webcrypto-web-push';
import { z } from 'zod';

// Only opaque capabilities from browser push services. Recheck stored values before sending too.
export const endpoint = z
  .string()
  .max(2048)
  .regex(
    /^https:\/\/(?:fcm\.googleapis\.com\/fcm\/send|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[A-Za-z0-9_:=-]+$/,
  );
const publicKey = z.string().regex(/^B[A-Za-z0-9_-]{86}$/);
export const device = z.object({
  endpoint,
  auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  p256dh: publicKey,
});
export type Device = z.infer<typeof device>;
const credentials = z.object({
  VAPID_PUBLIC_KEY: publicKey,
  VAPID_PRIVATE_KEY: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  VAPID_SUBJECT: z
    .string()
    .max(255)
    .regex(/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/),
});
export function settings(env: unknown) {
  const parsed = credentials.safeParse(env);
  if (!parsed.success) return null;
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = parsed.data;
  return { publicKey, privateKey, subject };
}
export type Sender = (
  record: Device,
  message: { id: number; ticketId: number | null; kind: string },
) => Promise<number>;
export function createSender(env: unknown): Sender | null {
  const config = settings(env);
  if (!config) return null;
  return async (record, { id, ticketId, kind }) => {
    const parsed = device.safeParse(record);
    if (!parsed.success) return 410;
    const { endpoint, auth, p256dh } = parsed.data;
    const payload = await buildPushPayload(
      {
        data: { id, ticketId, kind },
        options: { ttl: 300, topic: `newsroom-${id}` },
      },
      { endpoint, expirationTime: null, keys: { auth, p256dh } },
      config,
    );
    const response = await fetch(endpoint, {
      ...payload,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    return response.status;
  };
}
