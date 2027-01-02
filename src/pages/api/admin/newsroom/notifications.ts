import type { APIRoute } from 'astro';
import { and, desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../../db/client';
import { newsroomNotifications as inbox } from '../../../../db/schema';
import { editorOf } from '../../../../lib/admin';
import { reject } from '../../../../lib/newsroom-push/subscriptions';

export const GET: APIRoute = async (context) => {
  const before = z.coerce
    .number()
    .int()
    .positive()
    .safeParse(context.url.searchParams.get('before'));
  if (!before.success) return reject('Choose a valid inbox page.');
  const rows = await db
    .select({
      id: inbox.id,
      kind: inbox.kind,
      ticketId: inbox.ticketId,
      text: inbox.text,
      at: inbox.at,
      read: inbox.read,
    })
    .from(inbox)
    .where(and(eq(inbox.personId, editorOf(context).id), lt(inbox.id, before.data)))
    .orderBy(desc(inbox.id))
    .limit(101);
  return Response.json({ ok: true, notifications: rows.slice(0, 100), more: rows.length > 100 });
};
