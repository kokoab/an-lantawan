import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { sniff } from '../../core/media';
import { NewsroomError, requirePermission } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import {
  attachNewsroomFile,
  currentEvent,
  currentTicket,
  setDriveFolder,
  setEventDriveFolder,
} from '../../db/queries/admin/newsroom';
import { reserveEventFolder } from '../../db/queries/admin/newsroom-events';
import { visibleAttachment } from '../../db/queries/admin/newsroom-read';
import type { SignedInEditor } from '../../db/queries/auth';
import { newsroomFiles as files } from '../../db/schema';
import { canAccessDrive, canEditTicketFiles } from './access';
import { savedDocument } from './drive-recovery';
import { maxWorkingFile, workingFile } from './files';
import { connectDrive, docMime, invalidDrive } from './google';
import { checkLength, queryId } from './http';

type Ticket = Awaited<ReturnType<typeof currentTicket>>;
function checkAccess(ticket: Ticket, editor: SignedInEditor) {
  if (!canAccessDrive(ticket, editor.id, editor.permissions))
    throw new NewsroomError('Ask a ticket editor to give you access to these files.', 403);
}

const previewPath = (id: number, hash: string) =>
  `/api/admin/newsroom/drive?id=${id}&preview=${hash}`;
const ticketForm = z
  .strictObject({
    id: queryId,
    action: z.enum(['folder', 'document', 'upload']),
    file: z.instanceof(File).optional(),
  })
  .refine((input) => (input.action === 'upload') === Boolean(input.file));

const formSchema = z.union([
  ticketForm,
  z.strictObject({
    action: z.literal('event-folder'),
    id: queryId,
    projectId: queryId,
  }),
]);
const folderUrlFor = (id: string) => `https://drive.google.com/drive/folders/${id}`;
async function ensureEventFolder(
  db: Db,
  editor: SignedInEditor,
  drive: Awaited<ReturnType<typeof connectDrive>>,
  projectId: number,
  id: number,
  ticketId?: number,
) {
  const event = await currentEvent(db, projectId, id);
  if (event.driveFolderUrl) return drive.eventFolder(event);
  const release = await reserveEventFolder(db, projectId, id);
  if (!release) {
    const latest = await currentEvent(db, projectId, id);
    if (latest.driveFolderUrl) return drive.eventFolder(latest);
    throw new NewsroomError('The event folder is being created. Retry in a moment.', 409);
  }
  try {
    const folder = await drive.eventFolder(event);
    await setEventDriveFolder(db, editor, projectId, id, folderUrlFor(folder), ticketId);
    return folder;
  } finally {
    await release();
  }
}

export async function writeDrive(db: Db, editor: SignedInEditor, request: Request) {
  checkLength(request, maxWorkingFile + 16384);
  const data = await request.formData().catch(() => null);
  const parsed = formSchema.safeParse(data && Object.fromEntries(data));
  if (!data || !parsed.success || [...data.keys()].some((key) => data.getAll(key).length !== 1))
    throw new NewsroomError('Choose a ticket and a file or Drive action.');
  if (parsed.data.action === 'event-folder') {
    requirePermission(editor.permissions, 'tickets');
    const { projectId, id } = parsed.data;
    const drive = await connectDrive(db);
    return folderUrlFor(await ensureEventFolder(db, editor, drive, projectId, id));
  }
  const { id, action, file } = parsed.data;
  const ticket = await currentTicket(db, id);
  if (!canEditTicketFiles(ticket, editor.id, editor.permissions)) {
    if (ticket.stage === 'published')
      throw new NewsroomError('Published ticket files cannot be changed.', 409);
    throw new NewsroomError('Ask a ticket editor to give you access to these files.', 403);
  }
  const upload = file ? await workingFile(file) : undefined;
  return storeDriveItem(db, editor, ticket, action, upload);
}

export async function storeDriveItem(
  db: Db,
  editor: SignedInEditor,
  ticket: Ticket,
  action: 'folder' | 'document' | 'upload',
  upload?: Awaited<ReturnType<typeof workingFile>>,
  purpose: 'ticket' | 'comment' = 'ticket',
) {
  const id = ticket.id;
  if (!canEditTicketFiles(ticket, editor.id, editor.permissions))
    throw new NewsroomError('You cannot add files to this ticket.', 403);
  const drive = await connectDrive(db);
  const parent =
    ticket.eventId && !ticket.driveFolderUrl
      ? await ensureEventFolder(db, editor, drive, ticket.projectId, ticket.eventId, id)
      : undefined;
  const folder = await drive.folder(ticket, `${ticket.key} · ${ticket.title}`, parent);
  const folderUrl = folderUrlFor(folder);
  if (!ticket.driveFolderUrl) await setDriveFolder(db, editor, id, folderUrl);
  if (action === 'folder') return folderUrl;
  if (action === 'document') {
    const existing = await savedDocument(db, id);
    if (existing) return existing.url;
  }
  const name = upload?.name ?? ticket.title.slice(0, 250);
  const item = await drive.ensure(
    folder,
    upload?.hash ?? `doc-${id}`,
    name,
    upload?.mime ?? docMime,
    upload,
  );
  const url = upload
    ? `https://drive.google.com/file/d/${item.id}/view`
    : `https://docs.google.com/document/d/${item.id}/edit`;
  await attachNewsroomFile(
    db,
    editor,
    id,
    {
      name,
      url,
      kind: upload?.kind ?? 'drive-document',
      previewUrl: upload?.kind === 'drive-image' ? previewPath(id, upload.hash) : null,
    },
    purpose,
  );
  return url;
}

const previewQuery = z.strictObject({ id: queryId, preview: z.string().regex(/^[a-f0-9]{64}$/) });
export async function previewDrive(db: Db, editor: SignedInEditor, url: URL) {
  const input = previewQuery.safeParse(Object.fromEntries(url.searchParams));
  if (!input.success) throw invalidDrive();
  const { id, preview } = input.data;
  const ticket = await currentTicket(db, id);
  checkAccess(ticket, editor);
  const [file] = await db
    .select({ url: files.url })
    .from(files)
    .where(
      and(
        eq(files.ticketId, id),
        visibleAttachment,
        inArray(files.kind, ['drive-image', 'drive-comment-image']),
        eq(files.previewUrl, previewPath(id, preview)),
      ),
    )
    .limit(1);
  if (!file || !ticket.driveFolderUrl) throw invalidDrive();
  const drive = await connectDrive(db);
  const folder = await drive.folder(ticket);
  const { bytes, mime } = await drive.download(folder, file.url, preview, maxWorkingFile);
  if (sniff(bytes)?.mime !== mime) throw invalidDrive();
  return new Response(bytes, {
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

export async function approvedImages(db: Db, ticket: Ticket, ids: number[]) {
  const rows = await db
    .select()
    .from(files)
    .where(
      and(eq(files.ticketId, ticket.id), eq(files.kind, 'drive-image'), inArray(files.id, ids)),
    )
    .limit(ids.length);
  if (rows.length !== ids.length || !ticket.driveFolderUrl) throw invalidDrive();
  return ids.map((id) => {
    const file = rows.find((row) => row.id === id);
    const hash = file?.previewUrl?.split('preview=')[1];
    if (
      !file ||
      !hash ||
      !/^[a-f0-9]{64}$/.test(hash) ||
      file.previewUrl !== previewPath(ticket.id, hash)
    )
      throw invalidDrive();
    return { ...file, hash };
  });
}
