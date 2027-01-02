import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket, TicketFile } from '../../../core/newsroom';
import { saveWorkspace } from '../api';
import { uploadImage } from '../imageUpload';
import { drive } from '../tickets/editorial';
import { addFiles, fileFailureMessage, missingFiles } from './attachments';
import { DraftImages } from './draftImages';
import { applyDriveDefaults, duplicateRow, newRow, ticketFields } from './plan';

vi.mock('../api', () => ({ saveWorkspace: vi.fn() }));
vi.mock('../imageUpload', () => ({ uploadImage: vi.fn() }));
vi.mock('../tickets/editorial', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tickets/editorial')>()),
  drive: vi.fn(),
}));

const ticket = (id: number, overrides: Partial<Ticket> = {}) =>
  ({
    id,
    key: `AL-${id}`,
    stage: 'todo',
    files: [],
    ...overrides,
  }) as Ticket;
const doc: TicketFile = {
  id: 42,
  kind: 'drive-document',
  name: 'Doc',
  url: 'https://docs.google.com/test',
};
const draft = () => ({ ...newRow(), createFolder: true, createDocument: true });
const rich = (...refs: string[]) =>
  JSON.stringify({
    type: 'doc',
    content: [
      { type: 'paragraph', content: refs.map((ref) => ({ type: 'image', attrs: { ref } })) },
    ],
  });

describe('Plan file setup', () => {
  beforeEach(() => vi.resetAllMocks());

  it('excludes immutable tickets from retry and rechecks after a stale selection', async () => {
    const row = { ...draft(), fileUrl: 'https://example.org' };
    const immutable = ticket(7, { stage: 'published' });
    expect(missingFiles([row], { [row.rowId]: 7 }, [immutable])).toEqual([]);
    const failures = await addFiles([{ id: 7, row }], [immutable], new DraftImages('test'));
    expect(failures).toEqual([]);
    expect(drive).not.toHaveBeenCalled();
    expect(saveWorkspace).not.toHaveBeenCalled();
  });

  it('continues after missing images and service errors, then retries only unfinished work', async () => {
    const ref = 'a'.repeat(32);
    const rows = [
      { ...draft(), requirementsRich: rich(ref), fileUrl: 'https://example.org' },
      draft(),
      { ...draft(), createDocument: false },
    ];
    const linked = Object.fromEntries(rows.map((row, i) => [row.rowId, i + 1]));
    const images = new DraftImages('test');
    const first = await images.forRow(newRow());
    vi.spyOn(images, 'forRow').mockResolvedValue(first);
    vi.spyOn(images, 'clear').mockResolvedValue();
    vi.mocked(drive)
      .mockResolvedValue({ ok: true, url: 'https://drive.google.com/test' })
      .mockResolvedValueOnce({ ok: true, url: doc.url })
      .mockRejectedValueOnce(Error('Drive timed out.'));
    const tickets = [ticket(1), ticket(2), ticket(3)];
    const result = await addFiles(missingFiles(rows, linked, tickets), tickets, images);
    expect(result.map((f) => f.id)).toEqual([1, 2]);
    expect(fileFailureMessage(result)).toMatch(/AL-1.*device.*AL-2.*timed out/);
    expect(drive).toHaveBeenCalledTimes(3);
    expect(drive).toHaveBeenNthCalledWith(1, 1, 'document');
    expect(drive).toHaveBeenNthCalledWith(2, 2, 'document');
    expect(drive).toHaveBeenNthCalledWith(3, 3, 'folder');
    expect(images.clear).not.toHaveBeenCalled();
    expect(saveWorkspace).toHaveBeenCalledOnce();

    const folder = 'https://drive.google.com/test';
    const existing = { id: 123, name: 'Reference', kind: 'link', url: 'https://example.org' };
    const refreshed = [
      ticket(1, { files: [doc, existing], driveFolderUrl: folder }),
      ticket(2),
      ticket(3, { driveFolderUrl: folder }),
    ];
    const pending = missingFiles(rows, linked, refreshed);
    expect(pending.map((file) => file.id)).toEqual([1, 2]);
    first.drafts.set(ref, { file: new File(['image'], 'image.png') });
    vi.mocked(uploadImage).mockResolvedValue({ ...doc, id: 77, kind: 'private-image' });
    expect(await addFiles(pending, refreshed, images)).toEqual([]);
    expect(uploadImage).toHaveBeenCalledOnce();
    expect(images.clear).toHaveBeenCalledOnce();
    expect(drive).toHaveBeenCalledTimes(4);
    expect(drive).toHaveBeenLastCalledWith(2, 'document');
    expect(saveWorkspace).toHaveBeenCalledOnce();
  });

  it('retains successful uploads during partial failures, even with a stale file list', async () => {
    const a = 'a'.repeat(32),
      b = 'b'.repeat(32);
    const images = new DraftImages('test');
    const row = newRow();
    const local = await images.forRow(row);
    for (const ref of [a, b]) local.drafts.set(ref, { file: new File([ref], `${ref}.png`) });
    row.requirementsRich = rich(a, b);
    vi.spyOn(images, 'clear').mockResolvedValue();
    vi.mocked(uploadImage)
      .mockRejectedValueOnce(Error('Upload failed'))
      .mockResolvedValue({ ...doc, id: 101 });
    const pending = [{ id: 8, row }];
    const failed = await addFiles(pending, [ticket(8)], images);
    expect(failed[0].id).toBe(8);
    expect(uploadImage).toHaveBeenCalledTimes(2);
    expect(images.clear).not.toHaveBeenCalled();
    expect(await addFiles(pending, [ticket(8)], images)).toEqual([]);
    expect(uploadImage).toHaveBeenCalledTimes(3);
    expect(images.clear).toHaveBeenCalledOnce();
  });
});

describe('Plan Drive defaults', () => {
  it('resolves defaults for drafts and copies made before the connection check returned', () => {
    const row = newRow();
    const defaults = { folder: true, document: true };
    applyDriveDefaults(row, undefined, defaults);
    expect(row.pendingDriveDefaults).toBe(true);
    expect(ticketFields(row)).not.toHaveProperty('pendingDriveDefaults');
    const copy = duplicateRow(row, 'other');
    expect(copy.pendingDriveDefaults).toBe(true);
    applyDriveDefaults(row, true, defaults);
    expect(row).toMatchObject({ createFolder: true, createDocument: true });
    expect(row).not.toHaveProperty('pendingDriveDefaults');
    applyDriveDefaults(copy, false, defaults);
    expect(copy).toMatchObject({ createFolder: false, createDocument: false });
    expect(copy).not.toHaveProperty('pendingDriveDefaults');
  });
});
