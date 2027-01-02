import type { TicketFile } from '../../core/newsroom';
import { request } from './api';

export async function uploadImage(
  ticketId: number,
  file: File,
  purpose: 'ticket' | 'comment',
): Promise<TicketFile> {
  const body = new FormData();
  body.set('id', String(ticketId));
  body.set('file', file);
  body.set('purpose', purpose);
  return (
    await request<{ ok: true; file: TicketFile }>(
      { method: 'POST', body },
      '/api/admin/newsroom/images',
    )
  ).file;
}
