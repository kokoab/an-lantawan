import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listOngoing, listWaiting } from '../db/queries/admin/overview';
import { findPersonByName } from '../db/queries/admin/staff';
import {
  getStoryForEdit,
  getVersion,
  listAdminStories,
  listVersions,
  restoreVersion,
  setStoryState,
} from '../db/queries/admin/stories';
import { testDb } from '../db/test-db';
import { type StoryPayload, storyPayload } from './admin-schemas';
import { storyEditorProps } from './story-editor-props';
import { saveStoryPayload } from './story-save';

vi.mock('./admin', () => ({ record: vi.fn() }));

const editor = {
  id: 400,
  name: 'Editor',
  email: 'test@example.org',
  person: null,
  roleId: 2,
  permissions: [] as import('../core/newsroom').Permission[],
  avatarUrl: null,
};
function draft(): StoryPayload {
  return storyPayload.parse({
    intent: 'autosave',
    creationKey: crypto.randomUUID(),
    revision: null,
    sectionId: 400,
    kind: 'article',
    title: 'A story',
    slug: '',
    slugAuto: true,
    dek: '',
    body: { type: 'doc', content: [{ type: 'paragraph' }] },
    eventIds: [],
    credits: {
      writer: [{ id: 401, name: 'Sam' }],
      photographer: [],
      artist: [],
      editor: [{ id: 402, name: 'Sam' }],
    },
    coverId: null,
    cartoonOnTop: false,
    writerPhoto: false,
    videoUrl: '',
    tags: ['News'],
    shareTitle: '',
    shareSummary: '',
    pinned: null,
  });
}

let fixture: ReturnType<typeof testDb>;
beforeEach(() => {
  fixture = testDb();
  fixture.sqlite.exec(`
    INSERT INTO editors(id,name,email) VALUES(400,'Editor','test@example.org');
    INSERT INTO sections(id,name,slug) VALUES(400,'News','test-news');
    INSERT INTO people(id,name,slug) VALUES(401,'Sam','sam-1'),(402,'Sam','sam-2');
  `);
});
afterEach(() => fixture.sqlite.close());

async function start(payload = draft()) {
  const { db } = fixture;
  const saved = await saveStoryPayload(db, payload, editor, null);
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const story = await getStoryForEdit(db, saved.id);
  if (!story) throw new Error('Missing story');
  return { story, update: { ...payload, revision: saved.revision, creationKey: null } };
}

describe('editor saves', () => {
  it('shows each byline once with its own photo and most recent position, even for namesakes', async () => {
    const { db, sqlite } = fixture;
    sqlite.exec(`
      INSERT INTO media(id,key,kind,mime,bytes) VALUES(405,'sam.webp','image','image/webp',1234);
      UPDATE people SET photo_id=405 WHERE id=401;
      INSERT INTO staff_terms(person_id,school_year,position) VALUES
        (401,'2025-2026','News Editor'),(401,'2024-2025','Writer');
    `);
    const props = await storyEditorProps(db, null);
    const choices = props?.people.filter((person) => person.name === 'Sam');
    expect(choices).toHaveLength(2);
    expect(choices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 401, avatarUrl: '/media/sam.webp', position: 'News Editor' }),
        expect.objectContaining({ id: 402, avatarUrl: null, position: '' }),
      ]),
    );
  });

  it('replays a retried create once and preserves IDs even for identical names and editor credits', async () => {
    const { db, batches } = fixture;
    const p = draft();
    const { story, update } = await start(p);
    expect(await saveStoryPayload(db, p, editor, null)).toMatchObject({
      ok: true,
      id: story.id,
      revision: 1,
    });
    const props = await storyEditorProps(db, story.id);
    expect(props?.story.credits).toEqual(p.credits);
    await saveStoryPayload(db, update, editor, story);
    expect(batches).toHaveLength(1);
    const saved = await saveStoryPayload(db, { ...update, title: 'A change' }, editor, story);
    expect(saved).toMatchObject({ ok: true, revision: 2 });
    expect(batches.at(-1)?.join(' ')).not.toMatch(
      /story_authors|story_tags|story_media|story_events/,
    );
    expect((await getStoryForEdit(db, story.id))?.credits).toEqual(story.credits);
    expect(await listVersions(db, story.id)).toHaveLength(1);
  });

  it('rolls the new story, new tags, credits and added people back if a link fails', async () => {
    const { db, sqlite } = fixture;
    const p = draft();
    p.credits.writer.push({ id: null, name: 'New Person' });
    sqlite.exec(
      "CREATE TRIGGER fail_save BEFORE INSERT ON story_versions BEGIN SELECT RAISE(ABORT,'rollback'); END;",
    );
    await expect(saveStoryPayload(db, p, editor, null)).rejects.toThrow();
    expect(sqlite.prepare("select id from people where name='New Person'").get()).toBeUndefined();
    expect(sqlite.prepare("select id from tags where slug='news'").get()).toBeUndefined();
    expect(
      sqlite.prepare('select id from stories where creation_key=?').get(p.creationKey),
    ).toBeUndefined();
    sqlite.exec('DROP TRIGGER fail_save');
    const { story } = await start(p);
    expect(story.credits.map((c) => c.name)).toEqual(['Sam', 'New Person', 'Sam']);
  });

  it('keeps interleaved imported credits and avoids reindexing metadata-only edits', async () => {
    const { db, sqlite, batches } = fixture;
    const { story, update } = await start();
    sqlite.exec("update story_authors set sort = 5 where role = 'writer'");
    const imported = await getStoryForEdit(db, story.id);
    await saveStoryPayload(db, { ...update, shareTitle: 'Shared' }, editor, imported);
    expect(batches.at(-1)).toHaveLength(1);
    expect(batches.at(-1)?.[0]).not.toMatch(/"(title|dek|body)" =/);
    expect((await getStoryForEdit(db, story.id))?.credits).toEqual(imported?.credits);
  });

  it('rejects ambiguous typed names and enforces the core tag limit after deduplication', async () => {
    const { db } = fixture;
    const p = draft();
    p.credits.writer[0].id = null;
    expect(await saveStoryPayload(db, p, editor, null)).toMatchObject({
      ok: false,
      errors: { credits: expect.any(String) },
    });
    p.credits.writer[0].id = 401;
    p.tags = Array.from({ length: 11 }, (_, i) => `tag ${i}`);
    expect(await saveStoryPayload(db, p, editor, null)).toMatchObject({
      ok: false,
      errors: { tags: 'Use at most ten tags.' },
    });
    p.tags = Array.from({ length: 25 }, () => 'News');
    expect((await start(p)).story.tags).toEqual(['News']);
  });

  it('matches accented staff names independent of case, including decomposed text', async () => {
    const { db, sqlite } = fixture;
    sqlite.exec(
      "insert into people(id,name,slug) values(410,'PEÑA Ana','test-one'),(411,'Ána PéÑa','test-two'),(412,'ANA PEÑA','test-three')",
    );
    const p = draft();
    p.credits.writer = [
      { id: null, name: 'peña ana' },
      { id: null, name: 'ána péña' },
      { id: null, name: 'ana peña' },
    ];
    const { story } = await start(p);
    expect(story.credits.map((c) => c.personId)).toEqual([410, 411, 412, 402]);
    expect(await findPersonByName(db, 'PEÑA ANA')).toBe(410);
    expect(await findPersonByName(db, 'Ana Peña')).toBe(412);
    expect(await findPersonByName(db, 'Ana Pena')).toBeNull();
  });

  it('keeps the whole autosave session in the note and preserves published text on manual updates', async () => {
    const { db, sqlite } = fixture;
    const { story, update } = await start();
    sqlite.exec('update story_versions set saved_at = unixepoch() - 700');
    const headline = { ...update, title: 'Revised title' };
    await saveStoryPayload(db, headline, editor, story);
    const active = await getStoryForEdit(db, story.id);
    const body = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First paragraph' }] }],
    };
    await saveStoryPayload(db, { ...headline, revision: 2, body }, editor, active);
    const versions = await listVersions(db, story.id);
    expect(versions).toHaveLength(2);
    expect(versions[0].note).toBe('Changed the headline and first paragraph');
    await setStoryState(db, story.id, 'published', new Date(), 3);
    const published = await getStoryForEdit(db, story.id);
    expect(
      await saveStoryPayload(
        db,
        { ...headline, revision: 4, intent: 'save', body, title: 'Correction' },
        editor,
        published,
      ),
    ).toMatchObject({ ok: true });
    expect((await listVersions(db, story.id)).map((v) => v.title)).toEqual([
      'Correction',
      'Revised title',
      'A story',
    ]);
  });

  it('matches alumni and refuses guesses when an active and an archived name tie', async () => {
    const { db, sqlite } = fixture;
    sqlite.exec(
      "insert into people(id,name,slug,archived_at) values(410,'Ana Reyes','alumna',unixepoch())",
    );
    const p = draft();
    p.credits.writer = [{ id: null, name: 'ana reyes' }];
    expect((await start(p)).story.credits[0].personId).toBe(410);
    sqlite.exec("insert into people(id,name,slug) values(411,'Ana Reyes','staff-name')");
    expect(
      await saveStoryPayload(db, { ...p, creationKey: crypto.randomUUID() }, editor, null),
    ).toMatchObject({ ok: false, errors: { credits: expect.stringMatching(/Several people/) } });
  });

  it('returns a field error for a deleted cover and skips unpinning an unrelated story', async () => {
    const { db, batches } = fixture;
    const { story, update } = await start();
    expect(await saveStoryPayload(db, { ...update, coverId: 999 }, editor, story)).toMatchObject({
      ok: false,
      errors: { coverId: expect.stringMatching(/remove/i) },
    });
    expect(await saveStoryPayload(db, { ...update, pinned: false }, editor, story)).toMatchObject({
      ok: true,
      revision: 1,
    });
    expect(batches).toHaveLength(1);
  });

  it('only accepts one concurrent edit, including two tabs using the same account', async () => {
    const { db } = fixture;
    const { story, update } = await start();
    const saves = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        saveStoryPayload(
          db,
          {
            ...update,
            title: `Edit ${i}`,
            tags: [`Tag ${i}`],
          },
          editor,
          story,
        ),
      ),
    );
    const winner = saves.findIndex((s) => s.ok);
    expect(saves.filter((s) => s.ok)).toHaveLength(1);
    expect(saves.filter((s) => !s.ok && s.conflict?.revision === 2)).toHaveLength(49);
    expect(await getStoryForEdit(db, story.id)).toMatchObject({
      title: `Edit ${winner}`,
      tags: [`Tag ${winner}`],
    });
    expect((await listVersions(db, story.id))[0].title).toBe(`Edit ${winner}`);
  });

  it.each(['scheduled', 'published', 'archived'] as const)(
    'refuses automatic saves for %s before and inside the batch',
    async (status) => {
      const { db, sqlite } = fixture;
      const { story, update } = await start();
      sqlite
        .prepare('update stories set status = ?, published_at = unixepoch() + 60 where id = ?')
        .run(status, story.id);
      const current = await getStoryForEdit(db, story.id);
      for (const view of [current, story]) {
        expect(
          await saveStoryPayload(db, { ...update, title: 'Should stay local' }, editor, view),
        ).toMatchObject({ ok: false });
      }
      expect((await getStoryForEdit(db, story.id))?.title).toBe(story.title);
    },
  );

  it('treats due schedules as published in filters and excludes them from waiting', async () => {
    const { db } = fixture;
    const { story } = await start();
    await setStoryState(db, story.id, 'scheduled', new Date(Date.now() - 60000), story.revision);
    const filters = { sectionId: 400, kind: null, q: '', page: 1, perPage: 20 };
    expect((await listAdminStories(db, { ...filters, status: 'published' })).rows[0].status).toBe(
      'published',
    );
    expect((await listAdminStories(db, { ...filters, status: 'scheduled' })).total).toBe(0);
    expect((await listWaiting(db)).total).toBe(0);
    expect(await setStoryState(db, story.id, 'draft', null, story.revision)).toBeUndefined();
  });

  it('uses bounded batches for galleries and preserves history on restore', async () => {
    const { db, sqlite, batches } = fixture;
    const p = draft();
    const photos = Array.from({ length: 150 }, (_, i) => {
      const mediaId = i + 1;
      const key = `uploads/image${mediaId}.jpg`;
      sqlite
        .prepare("insert into media(id,key,kind,mime,bytes) values(?,?,'image','image/jpeg',123)")
        .run(mediaId, key);
      return { type: 'image', attrs: { mediaId, key, alt: 'Photo', caption: '' } };
    });
    p.body = { type: 'doc', content: photos };
    const { story, update } = await start(p);
    expect(story.mediaIds).toHaveLength(150);
    expect(batches[0].length).toBeLessThan(15);
    const saved = await saveStoryPayload(
      db,
      { ...update, body: draft().body },
      { ...editor, person: { id: 401, name: 'Sam' } },
      story,
    );
    expect(saved).toMatchObject({ ok: true, revision: 2 });
    expect((await getStoryForEdit(db, story.id))?.mediaIds).toHaveLength(0);
    const versions = await listVersions(db, story.id);
    expect(versions).toHaveLength(2);
    const version = await getVersion(db, story.id, versions[1].id);
    if (!version) throw new Error('Missing version');
    expect(await restoreVersion(db, story.id, version, editor.id, null, 'Restored', 1)).toBe(false);
    expect(await restoreVersion(db, story.id, version, editor.id, null, 'Restored', 2)).toBe(true);
    expect((await getStoryForEdit(db, story.id))?.mediaIds).toHaveLength(150);
  });
});

it('keeps the historical Sportsfest out of the ongoing events dashboard', async () => {
  const { db, sqlite } = fixture;
  sqlite.exec("insert into sportsfests(year,name,status) values (2026,'Archived demo','ongoing')");
  expect(await listOngoing(db)).toBeNull();
  sqlite.exec("insert into sportsfests(year,name,status) values (2027,'Current','ongoing')");
  expect((await listOngoing(db))?.sportsfest.year).toBe(2027);
});
