import { expect, it } from 'vitest';
import { issues, media } from '../../schema';
import { testDb } from '../../test-db';
import { getIssue } from '../issues';
import { deleteIssue, saveReaderFields } from './issues';
import { deleteMedia, mediaUsage } from './media';

it('uses the original cover dimensions and format for sharing a print issue', async () => {
  const { db, sqlite } = testDb();
  try {
    const [pdf, cover] = await db
      .insert(media)
      .values([
        { key: 'uploads/a.pdf', kind: 'pdf', mime: 'application/pdf', bytes: 1000 },
        {
          key: 'uploads/b.jpg',
          kind: 'image',
          mime: 'image/jpeg',
          bytes: 300,
          width: 736,
          height: 1040,
        },
      ])
      .returning();
    await db.insert(issues).values({
      title: 'Test',
      slug: 'test-issue',
      publishedOn: '2026-01-01',
      kind: 'newsletter',
      pdfId: pdf.id,
      coverId: cover.id,
      pages: 4,
    });
    expect(await getIssue(db, 'test-issue')).toMatchObject({
      coverKey: cover.key,
      coverMime: cover.mime,
      coverWidth: 736,
      coverHeight: 1040,
    });
  } finally {
    sqlite.close();
  }
});

it('protects used artwork, exposes one uploaded soundtrack and rejects competing reader changes', async () => {
  const { db, sqlite } = testDb();
  try {
    const [pdf, image] = await db
      .insert(media)
      .values([
        { key: 'uploads/a.pdf', kind: 'pdf', mime: 'application/pdf', bytes: 1000 },
        { key: 'uploads/b.jpg', kind: 'image', mime: 'image/jpeg', bytes: 300 },
      ])
      .returning();
    const [issue] = await db
      .insert(issues)
      .values({
        title: 'Test',
        slug: 'test-issue',
        publishedOn: '2026-01-01',
        kind: 'newsletter',
        pdfId: pdf.id,
        pages: 4,
      })
      .returning();
    const fields = {
      pdfId: pdf.id,
      pages: 4,
      backgroundColor: '#FFCC00',
      backgroundId: image.id,
      pageTurn: 'slide' as const,
      audioKey: 'uploads/c.mp3',
    };
    expect(await saveReaderFields(db, issue, fields)).toBe(true);
    expect(await saveReaderFields(db, issue, { ...fields, audioKey: null })).toBe(false);
    expect(await getIssue(db, issue.slug)).toMatchObject({
      backgroundKey: image.key,
      audioKey: fields.audioKey,
      pageTurn: 'slide',
      backgroundColor: '#FFCC00',
    });
    expect((await mediaUsage(db, image.id)).issues).toEqual([{ id: issue.id, title: issue.title }]);
    await expect(deleteMedia(db, image.id)).rejects.toThrow();
    expect(await deleteIssue(db, issue.id)).toMatchObject(fields);
    expect((await mediaUsage(db, image.id)).issues).toEqual([]);
  } finally {
    sqlite.close();
  }
});
