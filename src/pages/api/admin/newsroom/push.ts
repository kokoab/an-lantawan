import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { editorOf } from '../../../../lib/admin';
import { createSender, settings } from '../../../../lib/newsroom-push/push';
import { manageDevice, reject } from '../../../../lib/newsroom-push/subscriptions';

export const GET: APIRoute = () =>
  Response.json({ ok: true, publicKey: settings(env)?.publicKey ?? null });
export const POST: APIRoute = async (context) => {
  const person = editorOf(context).id;
  try {
    const limiter = (env as Cloudflare.Env & { PUSH_LIMITER: RateLimit }).PUSH_LIMITER;
    if (!(await limiter.limit({ key: `test:${person}` })).success)
      return reject('Wait a minute before sending another test.', 429);
    return await manageDevice(env.DB, person, context.request, createSender(env), true);
  } catch {
    return reject('Couldn’t send the test. Try again.', 500);
  }
};
