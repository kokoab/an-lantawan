import { z } from 'zod';
import { NewsroomError } from '../../core/newsroom-rules';
import type { Db } from '../../db/client';
import { driveCredentials } from './connections';
import { digest, type workingFile } from './files';
import { external, readService, secret } from './http';

const driveId = z.string().regex(/^[\w-]{1,200}$/);
const credentials = z.object({
  DRIVE_CLIENT_ID: secret,
  DRIVE_CLIENT_SECRET: secret,
  DRIVE_REFRESH_TOKEN: secret,
  DRIVE_FOLDER_ID: driveId,
});
export const configured = async (db: Db) =>
  credentials.safeParse(await driveCredentials(db)).success;
export const folderMime = 'application/vnd.google-apps.folder';
export const docMime = 'application/vnd.google-apps.document';
const metadata = z.object({
  id: driveId,
  mimeType: z.string(),
  parents: z.array(driveId),
  trashed: z.literal(false),
  appProperties: z.object({ newsroomKey: z.string() }),
  size: z.string().regex(/^\d+$/).optional(),
  capabilities: z.object({ canDownload: z.boolean() }).optional(),
});
const identity = z.object({ id: driveId, trashed: z.boolean() });
const candidate = metadata.extend({
  appProperties: z.object({ newsroomKey: z.string().optional() }).optional(),
});
type Item = z.infer<typeof metadata>;
type Upload = Awaited<ReturnType<typeof workingFile>>;
const fields = 'id,mimeType,parents,trashed,appProperties,size,capabilities(canDownload)';
const api = 'https://www.googleapis.com/drive/v3/files';
const unavailable =
  'Drive couldn’t complete this request. Check the connection and folder access, then retry.';
export class DriveItemUnavailable extends NewsroomError {}
export const invalidDrive = () =>
  new DriveItemUnavailable(
    'This file or folder changed. Check the ticket’s Drive folder and upload the approved file again.',
    409,
  );

function checked(item: Item, parent: string, key: string, mime: string) {
  if (
    item.parents.length !== 1 ||
    item.parents[0] !== parent ||
    item.appProperties.newsroomKey !== key ||
    item.mimeType !== mime
  )
    throw invalidDrive();
  return item;
}

// The publication grants offline access once. Staff sign-in tokens never enter this flow.
// https://developers.google.com/identity/protocols/oauth2/web-server#offline
export async function connectDrive(db: Db) {
  const config = credentials.safeParse(await driveCredentials(db));
  if (!config.success)
    throw new NewsroomError('Drive isn’t connected. You can still add links.', 503);
  const {
    DRIVE_CLIENT_ID: client_id,
    DRIVE_CLIENT_SECRET: client_secret,
    DRIVE_REFRESH_TOKEN: refresh_token,
    DRIVE_FOLDER_ID: root,
  } = config.data;
  const auth = await external('https://oauth2.googleapis.com/token', unavailable, {
    method: 'POST',
    body: new URLSearchParams({
      client_id,
      client_secret,
      refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  const { access_token } = await readService(auth, z.object({ access_token: secret }), unavailable);
  const authorization = `Bearer ${access_token}`;
  const get = (url: string) => external(url, unavailable, { headers: { authorization } });
  async function lookup(id: string) {
    const response = await external(
      `${api}/${id}?supportsAllDrives=true&fields=${fields}`,
      unavailable,
      { headers: { authorization } },
      invalidDrive,
    );
    const raw: unknown = await response.json().catch(() => null);
    const info = identity.safeParse(raw);
    if (!info.success || info.data.id !== id) throw new NewsroomError(unavailable, 502);
    if (info.data.trashed) throw invalidDrive();
    return raw;
  }
  async function item(id: string) {
    const result = metadata.safeParse(await lookup(id));
    if (!result.success) throw invalidDrive();
    return result.data;
  }
  async function document(url: string, parent: string, ticketId: number) {
    const match = /^https:\/\/docs\.google\.com\/document\/d\/([\w-]{1,200})\/edit$/.exec(url);
    if (!match) throw invalidDrive();
    return checked(await item(match[1]), parent, `doc-${ticketId}`, docMime).id;
  }
  // A pasted URL is never fetched. Only inspect an accessible Google item in
  // the expected publication folder. Never take over another ticket's item.
  async function link(id: string, parent: string, key: string, mime: string) {
    const result = candidate.safeParse(await lookup(id));
    if (
      !result.success ||
      result.data.parents.length !== 1 ||
      result.data.parents[0] !== parent ||
      result.data.mimeType !== mime ||
      (result.data.appProperties?.newsroomKey !== undefined &&
        result.data.appProperties.newsroomKey !== key)
    )
      throw new NewsroomError(
        'Choose an available item of the right type in the expected Drive folder.',
      );
    if (result.data.appProperties?.newsroomKey === key) return id;
    const updated = await external(
      `${api}/${id}?supportsAllDrives=true&fields=${fields}`,
      unavailable,
      {
        method: 'PATCH',
        headers: { authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ appProperties: { newsroomKey: key } }),
      },
    );
    const saved = await readService(updated, metadata, unavailable);
    if (saved.id !== id) throw invalidDrive();
    return checked(saved, parent, key, mime).id;
  }
  async function publicationFolder() {
    const result = z.object({ mimeType: z.literal(folderMime) }).safeParse(await lookup(root));
    if (!result.success) throw invalidDrive();
    return root;
  }
  // appProperties let a retry recover an external write even if D1 never received its ID.
  async function ensure(
    parent: string,
    key: string,
    name: string,
    mimeType: string,
    upload?: Upload,
  ) {
    const search = new URLSearchParams({
      q: `'${parent}' in parents and trashed=false and appProperties has { key='newsroomKey' and value='${key}' }`,
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      pageSize: '2',
      fields: `nextPageToken,incompleteSearch,files(${fields})`,
    });
    const found = await readService(
      await get(`${api}?${search}`),
      z.object({
        files: z.array(metadata),
        incompleteSearch: z.boolean().optional(),
        nextPageToken: z.string().optional(),
      }),
      unavailable,
    );
    if (found.incompleteSearch || found.nextPageToken || found.files.length > 1)
      throw invalidDrive();
    if (found.files.length) return checked(found.files[0], parent, key, mimeType);
    const target = upload
      ? 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&'
      : `${api}?`;
    const response = await external(
      `${target}supportsAllDrives=true&fields=${fields}`,
      unavailable,
      {
        method: 'POST',
        headers: {
          authorization,
          'Content-Type': 'application/json',
          ...(upload
            ? {
                'X-Upload-Content-Type': mimeType,
                'X-Upload-Content-Length': String(upload.bytes.byteLength),
              }
            : {}),
        },
        body: JSON.stringify({
          name,
          mimeType,
          parents: [parent],
          appProperties: { newsroomKey: key },
        }),
      },
    );
    let result = response;
    if (upload) {
      // https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable
      const session = URL.parse(response.headers.get('Location') ?? '');
      if (
        session?.origin !== 'https://www.googleapis.com' ||
        session.pathname !== '/upload/drive/v3/files' ||
        session.username ||
        session.password
      )
        throw new NewsroomError(unavailable, 502);
      result = await external(session, unavailable, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: upload.bytes,
      });
    }
    return checked(await readService(result, metadata, unavailable), parent, key, mimeType);
  }
  function folderId(url: string | null) {
    const match = /^https:\/\/drive\.google\.com\/drive\/folders\/([\w-]{1,200})$/.exec(url ?? '');
    if (!match) throw invalidDrive();
    return match[1];
  }
  async function eventFolder(event: {
    id: number;
    projectId: number;
    driveFolderUrl: string | null;
    name: string;
  }) {
    const key = `event-${event.projectId}-${event.id}`;
    if (!event.driveFolderUrl) return (await ensure(root, key, event.name, folderMime)).id;
    return checked(await item(folderId(event.driveFolderUrl)), root, key, folderMime).id;
  }
  async function folder(
    ticket: { id: number; projectId: number; driveFolderUrl: string | null },
    name?: string,
    parent = root,
  ) {
    const key = `folder-${ticket.id}`;
    if (!ticket.driveFolderUrl && name) return (await ensure(parent, key, name, folderMime)).id;
    const existing = await item(folderId(ticket.driveFolderUrl));
    const [container] = existing.parents;
    if (!container) throw invalidDrive();
    checked(existing, container, key, folderMime);
    // Reassigning a ticket keeps its files in place. Accept only the original
    // publication root or a verified event folder in this same project.
    if (container !== root) {
      const group = await item(container);
      const groupKey = group.appProperties.newsroomKey;
      if (
        !groupKey.startsWith(`event-${ticket.projectId}-`) ||
        !/^event-\d+-[1-9]\d*$/.test(groupKey)
      )
        throw invalidDrive();
      checked(group, root, groupKey, folderMime);
    }
    return existing.id;
  }
  async function download(parent: string, url: string, hash: string, max: number) {
    const match = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]{1,200})\/view$/.exec(url);
    if (!match) throw invalidDrive();
    const file = await item(match[1]);
    checked(file, parent, hash, file.mimeType);
    if (!file.capabilities?.canDownload || !/^image\/(png|jpeg|gif|webp)$/.test(file.mimeType))
      throw invalidDrive();
    const size = Number(file.size);
    if (!Number.isSafeInteger(size) || size <= 0 || size > max)
      throw new NewsroomError('Choose a smaller image for this action.', 413);
    const response = await get(`${api}/${file.id}?alt=media&supportsAllDrives=true`);
    const reader = response.body?.getReader();
    if (!reader) throw invalidDrive();
    const bytes = new Uint8Array(size);
    let offset = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > size - offset) {
        await reader.cancel();
        throw invalidDrive();
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== size || (await digest(bytes)) !== hash) throw invalidDrive();
    return { bytes, mime: file.mimeType };
  }
  return { folder, eventFolder, document, publicationFolder, link, ensure, download };
}
