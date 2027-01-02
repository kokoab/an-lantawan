import { z } from 'zod';
import { NewsroomError, requirePermission, secureUrl } from '../../../../core/newsroom-rules';
import { db } from '../../../../db/client';
import { currentTicket } from '../../../../db/queries/admin/newsroom';
import { facebookCredentials } from '../../../../lib/newsroom-integrations/connections';
import {
  facebookConfig as config,
  facebookPublication,
  publishFacebook,
} from '../../../../lib/newsroom-integrations/facebook-publish';
import {
  checkLength,
  endpoint,
  external,
  queryId,
  readService,
} from '../../../../lib/newsroom-integrations/http';

const post = z.object({
  permalink_url: secureUrl.refine((value) => {
    const host = URL.parse(value)?.hostname ?? '';
    return host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch';
  }),
  message: z.string().optional(),
  created_time: z.string().refine((value) => Number.isFinite(Date.parse(value))),
});
// https://developers.facebook.com/docs/graph-api/reference/page/published_posts/
export const GET = endpoint(async ({ url }, editor) => {
  requirePermission(editor.permissions, 'publish');
  const query = z.strictObject({ id: queryId }).safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) throw new NewsroomError('Choose a ticket.');
  const ticket = await currentTicket(db, query.data.id);
  const parsed = config.safeParse(await facebookCredentials(db));
  if (!parsed.success) throw new NewsroomError('Facebook Page access isn’t connected.', 503);
  const {
    FACEBOOK_PAGE_ID: page,
    FACEBOOK_GRAPH_VERSION: version,
    FACEBOOK_PAGE_ACCESS_TOKEN: token,
  } = parsed.data;
  const target = new URL(`https://graph.facebook.com/${version}/${page}/published_posts`);
  target.search = new URLSearchParams({
    fields: 'permalink_url,message,created_time',
    limit: '25',
  }).toString();
  const problem = 'Couldn’t read recent Facebook posts. Check the Page connection.';
  const response = await external(target, problem, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const result = await readService(
    response,
    z.object({ data: z.array(z.unknown()).max(25) }),
    problem,
  );
  const time = Date.parse(ticket.publishedAt ?? ticket.postAt ?? new Date().toISOString());
  const caption = ticket.caption.trim().toLowerCase().slice(0, 80);
  const posts = result.data
    .flatMap((raw) => {
      const item = post.safeParse(raw);
      if (!item.success) return [];
      const { permalink_url: url, message = '', created_time } = item.data;
      const at = new Date(created_time).toISOString();
      const score =
        Number(!!ticket.websiteUrl && message.includes(ticket.websiteUrl)) * 4 +
        Number(!!caption && message.toLowerCase().includes(caption)) * 2 +
        Number(Math.abs(Date.parse(at) - time) < 3600000);
      return [{ url, text: message.slice(0, 500), at, score }];
    })
    .sort((a, b) => b.score - a.score || b.at.localeCompare(a.at))
    .map(({ url, text, at }) => ({ url, text, at }));
  return Response.json({ ok: true, posts });
});

export const POST = endpoint(async ({ request }, editor) => {
  requirePermission(editor.permissions, 'publish');
  checkLength(request, 64 * 1024);
  const input = facebookPublication.safeParse(await request.json().catch(() => null));
  if (!input.success)
    throw new NewsroomError(
      'Confirm the post, enter a caption and choose up to 10 different photos.',
    );
  const parsed = config.safeParse(await facebookCredentials(db));
  if (!parsed.success) throw new NewsroomError('Facebook Page access isn’t connected.', 503);
  return Response.json({
    ok: true,
    url: await publishFacebook(db, editor, input.data, parsed.data),
  });
});
