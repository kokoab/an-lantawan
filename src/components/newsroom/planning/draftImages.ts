import { InlineImages } from '../tickets/inlineImages';
import { imageNodes, readRich } from '../tickets/richText';
import type { Row } from './plan';

// An upload must belong to a real ticket. Keep pending files on this browser,
// partitioned by user/project/month/row, and save only image hashes in the plan.
const storeName = 'images';
const lifetime = 7 * 24 * 60 * 60 * 1000;
type Entry = { file: File; expires: number };

function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('al-plan-files', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName).createIndex('expires', 'expires');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function cache<T>(run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const request = run(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function expireImages() {
  await cache((store) => {
    const stale = store.index('expires').openKeyCursor(IDBKeyRange.upperBound(Date.now()));
    stale.onsuccess = () => {
      const cursor = stale.result;
      if (cursor) {
        store.delete(cursor.primaryKey);
        cursor.continue();
      }
    };
    return stale;
  });
}
export function imageRefs(row: Row): string[] {
  return [...new Set<string>(imageNodes(readRich(row.requirementsRich)).map((n) => n.attrs?.ref))];
}
class Images extends InlineImages {
  // Keep an editable document valid when collapsing and reopening a row,
  // even before the next autosave turns temporary refs into content hashes.
  override insert(files: File[], count: number) {
    const nodes = super.insert(files, count);
    for (const node of nodes) {
      const item = this.drafts.get(node.attrs.ref);
      if (!item) continue;
      this.drafts.delete(node.attrs.ref);
      node.attrs.ref = crypto.randomUUID().replaceAll('-', '');
      this.drafts.set(node.attrs.ref, item);
    }
    return nodes;
  }
}
export class DraftImages {
  private rows = new Map<string, Images>();
  private cached = new Set<string>();
  constructor(private scope: string) {}
  private key(row: Row, ref: string) {
    return `${this.scope}:${row.rowId}:${ref}`;
  }
  async forRow(row: Row) {
    const images = this.rows.get(row.rowId) ?? new Images();
    this.rows.set(row.rowId, images);
    for (const ref of imageRefs(row)) {
      if (images.drafts.has(ref)) continue;
      const key = this.key(row, ref);
      const entry: Entry | undefined = await cache((store) => store.get(key));
      if (entry && entry.expires > Date.now()) {
        images.drafts.set(ref, { file: entry.file, ref });
        this.cached.add(key);
      }
    }
    return images;
  }
  async prepare(row: Row) {
    const images = this.rows.get(row.rowId);
    if (!images || !imageRefs(row).length) return;
    const original = imageRefs(row);
    row.requirementsRich = await images.prepare(row.requirements, row.requirementsRich);
    for (const ref of original) {
      const draft = images.drafts.get(ref);
      if (!draft?.ref) continue;
      const key = this.key(row, draft.ref);
      if (this.cached.has(key)) continue;
      await cache((store) => store.put({ file: draft.file, expires: Date.now() + lifetime }, key));
      this.cached.add(key);
      images.drafts.set(draft.ref, draft);
    }
  }
  async check(row: Row) {
    if (!imageRefs(row).length) return;
    const images = await this.forRow(row);
    if (imageRefs(row).some((ref) => !images.drafts.has(ref)))
      throw Error(
        'Open “' +
          row.title +
          '” on the device where its images were added, or remove and reattach them here.',
      );
  }
  async clear(row: Row) {
    const images = this.rows.get(row.rowId);
    this.rows.delete(row.rowId);
    for (const ref of imageRefs(row)) {
      const key = this.key(row, images?.drafts.get(ref)?.ref ?? ref);
      this.cached.delete(key);
      await cache((store) => store.delete(key));
    }
  }
}
