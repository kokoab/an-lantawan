import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db } from '../../../../db/client';
import {
  getNewsroomTicket,
  planHistory,
  projectPlans,
  projectTickets,
  ticketHistory,
} from '../../../../db/queries/admin/newsroom-read';

import { editorOf } from '../../../../lib/admin';
import { visibleTicket } from '../../../../lib/newsroom-integrations/access';

const id = z.coerce.number().int().positive();
const query = z.union([
  z.strictObject({ ticketId: id, detail: z.literal('1').optional(), before: id.optional() }),
  z.strictObject({ projectId: id, tickets: z.literal('1'), before: id.optional() }),
  z.strictObject({ projectId: id }),
  z.strictObject({ id, before: id.optional() }),
]);
export const GET: APIRoute = async (context) => {
  const { url } = context;
  const editor = editorOf(context);
  const parsed = query.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success)
    return Response.json({ ok: false, message: 'Choose a plan or ticket.' }, { status: 400 });
  const data = parsed.data;
  if ('ticketId' in data) {
    if (data.detail) {
      const ticket = await getNewsroomTicket(db, data.ticketId);
      return Response.json({ ok: true, ticket: ticket && visibleTicket(ticket, editor) });
    }
    return Response.json({
      ok: true,
      activity: await ticketHistory(db, data.ticketId, data.before, editor),
    });
  }
  if ('tickets' in data) {
    const page = await projectTickets(db, data.projectId, data.before);
    return Response.json({
      ok: true,
      next: page.next,
      tickets: page.tickets.map((ticket) => visibleTicket(ticket, editor)),
    });
  }
  if ('projectId' in data)
    return Response.json({ ok: true, plans: await projectPlans(db, data.projectId, editor) });
  return Response.json({ ok: true, versions: await planHistory(db, data.id, editor, data.before) });
};
