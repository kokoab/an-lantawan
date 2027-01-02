import astro from '@astrojs/cloudflare/entrypoints/server';
import { runDelivery } from './lib/newsroom-push/delivery';
import { createSender } from './lib/newsroom-push/push';

export default {
  fetch: astro.fetch,
  async scheduled(_controller: ScheduledController, env: Cloudflare.Env) {
    await runDelivery(env.DB, createSender(env));
  },
};
