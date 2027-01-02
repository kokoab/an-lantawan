import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { editorOf } from '../../../../lib/admin';
import { createSender } from '../../../../lib/newsroom-push/push';
import { manageDevice, reject } from '../../../../lib/newsroom-push/subscriptions';

export const POST: APIRoute = async (context) => {
  const person = editorOf(context).id;
  try {
    const limiter = (env as Cloudflare.Env & { PUSH_LIMITER: RateLimit }).PUSH_LIMITER;
    if (!(await limiter.limit({ key: `device:${person}` })).success)
      return reject('Wait a minute, then try again.', 429);
    return await manageDevice(env.DB, person, context.request, createSender(env));
  } catch {
    return reject('Couldn’t update this device. Try again.', 500);
  }
};
