import type { Ticket } from '../../../core/newsroom';
import { saveWorkspace } from '../api';
import { uploadImage } from '../imageUpload';
import { drive, failure } from '../tickets/editorial';
import { imageRef } from '../tickets/richText';
import { type DraftImages, imageRefs } from './draftImages';
import type { Row } from './plan';

export type PendingFile = { id: number; row: Row };
export type FileFailure = { id: number; key: string; message: string };

function remaining(row: Row, ticket?: Ticket) {
  const files = ticket?.files ?? [];
  const link = row.fileUrl && !files.some((file) => file.url === row.fileUrl);
  const doc = row.createDocument && !files.some((file) => file.kind === 'drive-document');
  const folder = row.createFolder && !ticket?.driveFolderUrl;
  const refs = imageRefs(row).filter(
    (ref) => !files.some((file) => !file.kind.endsWith('-comment-image') && imageRef(file) === ref),
  );
  return { link, doc, folder, refs };
}

// Created row IDs remain in the plan. Retrying file setup never runs createTickets again.
export function missingFiles(
  rows: Row[],
  linked: Record<string, number>,
  tickets: Ticket[],
): PendingFile[] {
  const current = new Map(tickets.map((t) => [t.id, t]));
  return rows.flatMap((row) => {
    const id = linked[row.rowId];
    const ticket = current.get(id);
    if (!ticket || ticket.stage === 'published') return [];
    const { link, doc, folder, refs } = remaining(row, ticket);
    return link || doc || folder || refs.length ? [{ id, row }] : [];
  });
}

export async function addFiles(pending: PendingFile[], tickets: Ticket[], images: DraftImages) {
  const current = new Map(tickets.map((t) => [t.id, t]));
  const failures: FileFailure[] = [];
  for (const { id, row } of pending) {
    const ticket = current.get(id);
    if (ticket?.stage === 'published') continue;
    const { link, doc, folder, refs } = remaining(row, ticket);
    const problems = new Set<string>();
    // Failed files can be retried independently, even on the same ticket.
    async function attempt(action: () => Promise<unknown>) {
      try {
        await action();
      } catch (reason) {
        problems.add(failure(reason));
      }
    }
    if (refs.length) {
      await attempt(async () => {
        const drafts = (await images.forRow(row)).drafts;
        for (const ref of refs) {
          await attempt(async () => {
            const draft = drafts.get(ref);
            if (!draft) throw Error('Retry on the device where the images were added.');
            draft.id ??= (await uploadImage(id, draft.file, 'ticket')).id;
          });
        }
      });
      if (!problems.size) await images.clear(row).catch(() => {});
    }
    if (link) {
      await attempt(() =>
        saveWorkspace('addFile', {
          id,
          name: row.fileName || new URL(row.fileUrl).hostname,
          url: row.fileUrl,
          kind: 'link',
        }),
      );
    }
    // The document endpoint ensures both folder and document, keyed by ticket ID.
    if (doc || folder) await attempt(() => drive(id, doc ? 'document' : 'folder'));
    if (problems.size)
      failures.push({ id, key: ticket?.key ?? `#${id}`, message: [...problems].join(' ') });
  }
  return failures;
}

export function fileFailureMessage(failures: FileFailure[]) {
  const byReason = new Map<string, string[]>();
  for (const { key, message } of failures) {
    const tickets = byReason.get(message) ?? [];
    tickets.push(key);
    byReason.set(message, tickets);
  }
  return [...byReason]
    .map(([message, keys]) => `File setup failed for ${keys.join(', ')}. ${message}`)
    .join(' ');
}
