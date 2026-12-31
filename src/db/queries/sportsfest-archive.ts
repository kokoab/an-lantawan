import { and, eq, sql } from 'drizzle-orm';
import {
  ARCHIVE_ROWS,
  type ArchiveRecord,
  type ArchiveRow,
  applyCorrection,
  archiveCorrection,
  archiveKey,
} from '../../core/sportsfest/archive';
import type { Db } from '../client';
import { settings } from '../schema';

/** A JSON key set keeps large archives below D1’s per-statement parameter limit. */
export async function archiveRows(db: Db, slug?: string) {
  const rows = ARCHIVE_ROWS.filter((r) => !slug || r.slug === slug);
  if (!rows.length) return [];
  const keys = rows.map((row) => archiveKey(row.id));
  const saved = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(sql`${settings.key} in (select value from json_each(${JSON.stringify(keys)}))`);
  const byKey = new Map(saved.map((s) => [s.key, s.value]));
  return rows.map((row) => applyCorrection(row, byKey.get(archiveKey(row.id))));
}

/** A reset leaves a fresh revision so a stale tab cannot recreate a deleted correction. */
export async function saveArchiveRecord(
  db: Db,
  base: ArchiveRow,
  edit: ArchiveRecord | null,
  revision: string,
  editorId: number,
) {
  const key = archiveKey(base.id);
  const value = archiveCorrection(base, edit);
  const written = revision
    ? await db
        .update(settings)
        .set({ value, updatedBy: editorId, updatedAt: sql`unixepoch()` })
        .where(
          and(
            eq(settings.key, key),
            sql`json_extract(${settings.value}, '$.revision') = ${revision}`,
          ),
        )
        .returning({ key: settings.key })
    : await db
        .insert(settings)
        .values({ key, value, updatedBy: editorId })
        .onConflictDoNothing()
        .returning({ key: settings.key });
  return written.length === 1;
}
