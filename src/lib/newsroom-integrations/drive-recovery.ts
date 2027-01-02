import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { NewsroomError, requirePermission } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import { currentEvent, currentTicket } from '../../db/queries/admin/newsroom';
import { recoverEventFolder, reserveEventFolder } from '../../db/queries/admin/newsroom-events';
import { recoverTicketDriveItem } from '../../db/queries/admin/newsroom-tickets';
import type { SignedInEditor } from '../../db/queries/auth';
import { newsroomFiles as files } from '../../db/schema';
import { canAccessDrive, canEditTicketFiles } from './access';
import { connectDrive, DriveItemUnavailable, docMime, folderMime } from './google';
import { checkLength, id } from './http';

const url = z.string().trim().max(2048);
const input = z.strictObject({
  id,
  projectId: id.optional(),
  folder: url,
  document: url.optional(),
  action: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('check') }),
    z.strictObject({ type: z.literal('replace'), item: z.enum(['folder', 'document', 'event']) }),
    z.strictObject({ type: z.literal('link'), item: z.enum(['folder', 'document', 'event']), url }),
  ]),
});
const stale = () => new NewsroomError('The Drive link changed. Refresh and check again.', 409);
const folderUrl = (value: string) => `https://drive.google.com/drive/folders/${value}`;
async function available(read: () => Promise<string>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof DriveItemUnavailable) return null;
    throw error;
  }
}

export async function savedDocument(db: Db, ticketId: number) {
  const [doc] = await db
    .select({ url: files.url, id: files.id })
    .from(files)
    .where(and(eq(files.ticketId, ticketId), eq(files.kind, 'drive-document')))
    .orderBy(desc(files.id))
    .limit(1);
  return doc;
}

export async function recoverDrive(db: Db, editor: SignedInEditor, request: Request) {
  checkLength(request, 8192);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new NewsroomError('Choose a Drive folder or Google Doc to check.');
  const { id, projectId, action, folder, document } = parsed.data;
  if (projectId || action.type === 'link') requirePermission(editor.permissions, 'tickets');
  const event = projectId ? await currentEvent(db, projectId, id) : null;
  const ticket = projectId ? null : await currentTicket(db, id);
  if (ticket && !canAccessDrive(ticket, editor.id, editor.permissions))
    throw new NewsroomError('You cannot open these files.', 403);
  if (
    ticket &&
    action.type !== 'check' &&
    !canEditTicketFiles(ticket, editor.id, editor.permissions)
  )
    throw new NewsroomError('Published ticket files cannot be changed.', 409);
  const doc = ticket ? await savedDocument(db, id) : null;
  if ((event ?? ticket)?.driveFolderUrl !== folder || doc?.url !== document) throw stale();
  const drive = await connectDrive(db);
  let parent: string | null;
  let name: string;
  if (event) {
    parent = await available(() => drive.eventFolder(event));
    name = event.name;
  } else if (ticket) {
    parent = await available(() => drive.folder(ticket));
    name = parent ? ticket.title.slice(0, 250) : `${ticket.key} · ${ticket.title}`;
  } else throw stale();
  const issue = !parent
    ? event
      ? 'event'
      : 'folder'
    : doc && !(await available(() => drive.document(doc.url, parent, id)))
      ? 'document'
      : null;
  if (action.type === 'check') return { issue };
  // Re-check on the server. A restored item, expired grant or service outage
  // must never turn a stale warning into a write.
  if (issue !== action.item) throw stale();
  const isDoc = issue === 'document';
  const key = event ? `event-${event.projectId}-${id}` : isDoc ? `doc-${id}` : `folder-${id}`;
  const mime = isDoc ? docMime : folderMime;
  let destination = parent;
  if (!destination) {
    destination = await available(drive.publicationFolder);
    if (!destination)
      throw new NewsroomError(
        'Restore the publication folder or ask a Super admin to check the Drive connection.',
        409,
      );
    if (ticket?.eventId) {
      const group = await currentEvent(db, ticket.projectId, ticket.eventId);
      if (group.driveFolderUrl) {
        destination = await available(() => drive.eventFolder(group));
        if (!destination)
          throw new NewsroomError(
            'Restore the event folder in Drive or repair it from Edit event in the plan first.',
            409,
          );
      }
    }
  }
  const release = event ? await reserveEventFolder(db, event.projectId, id, folder) : null;
  if (event && !release) throw stale();
  try {
    let next: string;
    if (action.type === 'link') {
      const pattern = isDoc
        ? /^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{1,200})(?:\/(?:edit|view)?)?(?:[?#].*)?$/
        : /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]{1,200})\/?(?:[?#].*)?$/;
      const target = pattern.exec(action.url)?.[1];
      if (!target)
        throw new NewsroomError(
          isDoc ? 'Paste a Google Docs link.' : 'Paste a Google Drive folder link.',
        );
      const linked = await available(() => drive.link(target, destination, key, mime));
      if (!linked)
        throw new NewsroomError(
          'Drive cannot access that item. Check sharing and its location, then try again.',
        );
      next = linked;
    } else next = (await drive.ensure(destination, key, name, mime)).id;
    const updated = isDoc ? `https://docs.google.com/document/d/${next}/edit` : folderUrl(next);
    if (event) await recoverEventFolder(db, editor, event.projectId, id, folder, updated);
    else if (ticket)
      await recoverTicketDriveItem(db, editor, ticket, updated, isDoc ? doc?.id : undefined);
    return { issue: null, url: updated };
  } finally {
    await release?.();
  }
}
