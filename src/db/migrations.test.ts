import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from './schema';
import { applyMigrations, migrationFiles as files, migrationsDir } from './test-db';

type Row = Record<string, unknown>;

function rows(db: DatabaseSync, sql: string, ...params: Array<string | number>): Row[] {
  return db
    .prepare(sql)
    .all(...params)
    .map((row) => ({ ...row }));
}

function migratedDb() {
  const db = new DatabaseSync(':memory:');
  applyMigrations(db);
  return db;
}

function indexColumns(db: DatabaseSync, index: string) {
  return rows(db, `PRAGMA index_info("${index}")`)
    .sort((a, b) => Number(a.seqno) - Number(b.seqno))
    .map((column) => column.name);
}

describe('migration metadata', () => {
  const journal: { entries: Array<{ idx: number; tag: string; when: number }> } = JSON.parse(
    readFileSync(`${migrationsDir}meta/_journal.json`, 'utf8'),
  );
  const snapshot = (idx: number): { id: string; prevId: string } =>
    JSON.parse(
      readFileSync(`${migrationsDir}meta/${String(idx).padStart(4, '0')}_snapshot.json`, 'utf8'),
    );

  it('names every file with a number and a description', () => {
    for (const name of files) expect(name).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
    expect(files.map((name) => Number(name.slice(0, 4)))).toEqual(files.map((_, i) => i));
  });

  it('lists every migration file once, in order, with rising timestamps', () => {
    expect(journal.entries.map((entry) => `${entry.tag}.sql`)).toEqual(files);
    expect(journal.entries.map((entry) => entry.idx)).toEqual(files.map((_, i) => i));
    const times = journal.entries.map((entry) => entry.when);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
  });

  it('chains every snapshot to the one before it, so db:generate diffs from the latest', () => {
    expect(snapshot(0).prevId).toBe('00000000-0000-0000-0000-000000000000');
    for (let idx = 1; idx < files.length; idx++) {
      expect(snapshot(idx).prevId, `snapshot ${idx}`).toBe(snapshot(idx - 1).id);
    }
  });
});

/**
 * Migration 0010 added these with `ADD COLUMN ... REFERENCES`, which cannot carry the schema's
 * ON DELETE SET NULL, so the database has NO ACTION. Changing it needs a rebuild of each table,
 * `stories` included, and nothing deletes people (the admin archives them). When a rebuild fixes
 * one, remove it here and the test will hold it to the schema.
 */
const foreignKeysWithoutSetNull = new Set([
  'activity_log.person_id',
  'sessions.person_id',
  'stories.updated_by_person_id',
  'story_versions.person_id',
]);

describe('the migrated database matches src/db/schema', () => {
  const db = migratedDb();
  const tables = Object.values(schema).filter((value) => is(value, SQLiteTable)) as SQLiteTable[];

  it('has a table for every schema table and no unexplained extras', () => {
    const declared = tables.map((table) => getTableConfig(table).name);
    const actual = rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((row) =>
      String(row.name),
    );
    // The search index is created by hand-written SQL: a virtual table plus its shadow tables.
    const extras = actual.filter(
      (name) =>
        !declared.includes(name) && !/^stories_fts(_|$)/.test(name) && name !== 'sqlite_sequence',
    );
    expect(extras).toEqual([]);
    expect(declared.filter((name) => !actual.includes(name))).toEqual([]);
  });

  it.each(tables.map((table) => [getTableConfig(table).name, table] as const))(
    '%s: columns and indexes',
    (name, table) => {
      const config = getTableConfig(table);

      const actualColumns = rows(db, `PRAGMA table_info("${name}")`);
      expect(actualColumns.map((c) => c.name).sort()).toEqual(
        config.columns.map((c) => c.name).sort(),
      );
      for (const column of config.columns) {
        const actual = actualColumns.find((c) => c.name === column.name);
        expect(String(actual?.type).toLowerCase(), `${name}.${column.name} type`).toBe(
          column.getSQLType(),
        );
        expect(actual?.notnull === 1, `${name}.${column.name} not null`).toBe(column.notNull);
      }

      // drizzle-kit leaves the ON DELETE action off `ADD COLUMN ... REFERENCES`, so compare it.
      const actualForeignKeys = rows(db, `PRAGMA foreign_key_list("${name}")`);
      let declaredForeignKeys = 0;
      for (const foreignKey of config.foreignKeys) {
        const { columns, foreignTable, foreignColumns } = foreignKey.reference();
        columns.forEach((column, i) => {
          declaredForeignKeys++;
          const actual = actualForeignKeys.find(
            (fk) =>
              fk.from === column.name &&
              fk.table === getTableConfig(foreignTable).name &&
              fk.to === foreignColumns[i].name,
          );
          expect(actual, `${name}.${column.name} foreign key`).toBeDefined();
          const known = foreignKeysWithoutSetNull.has(`${name}.${column.name}`);
          expect(actual?.on_delete, `${name}.${column.name} on delete`).toBe(
            known ? 'NO ACTION' : (foreignKey.onDelete ?? 'no action').toUpperCase(),
          );
        });
      }
      expect(actualForeignKeys, `${name} foreign keys`).toHaveLength(declaredForeignKeys);

      // Indexes made with CREATE INDEX. Unique column constraints also arrive this way, as `*_unique`.
      const actualIndexes = rows(db, `PRAGMA index_list("${name}")`).filter(
        (i) => i.origin === 'c',
      );
      for (const { config: index } of config.indexes) {
        const actual = actualIndexes.find((i) => i.name === index.name);
        expect(actual, `${name} is missing index ${index.name}`).toBeDefined();
        expect(actual?.unique === 1, `${index.name} uniqueness`).toBe(index.unique);
        // Expression indexes (lower(name)) have no plain column list to compare.
        if (index.columns.every((c) => is(c, SQLiteColumn))) {
          expect(indexColumns(db, index.name), `${index.name} columns`).toEqual(
            index.columns.map((c) => (c as SQLiteColumn).name),
          );
        }
      }
      const declared = config.indexes.map(({ config: index }) => index.name);
      const undeclared = actualIndexes
        .map((i) => String(i.name))
        .filter((index) => !declared.includes(index) && !index.endsWith('_unique'));
      expect(undeclared, `${name} has indexes the schema does not declare`).toEqual([]);
    },
  );
});

/** The database as it stood just before `migration`, holding a few of each row type. */
function databaseBefore(migration: string) {
  const at = files.indexOf(migration);
  if (at < 0) throw new Error(`${migration} is not in migrations/`);
  const db = new DatabaseSync(':memory:');
  applyMigrations(db, files.slice(0, at));
  const doc = (text: string) =>
    JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
  db.exec(`
    INSERT INTO people (name, slug) VALUES ('Ana Reyes', 'ana-reyes');
    INSERT INTO media (key, kind, mime, bytes) VALUES ('issues/one.pdf', 'pdf', 'application/pdf', 10);
    INSERT INTO issues (kind, title, slug, published_on, pdf_id)
      VALUES ('newsletter', 'First issue', 'first-issue', '2026-01-01', 1);
    INSERT INTO stories (section_id, kind, status, title, slug, body, published_at)
      VALUES ((SELECT min(id) FROM sections), 'article', 'published', 'Typhoon relief reaches Tacloban',
        'typhoon-relief', '${doc('Volunteers packed boxes')}', 1700000000),
      ((SELECT min(id) FROM sections), 'letter', 'draft', 'A letter', 'a-letter', '${doc('Dear editor')}', NULL);
  `);
  return db;
}

const tablesTouched = ['stories', 'issues', 'people', 'media', 'sections'];
const snapshotOf = (db: DatabaseSync, table: string, columns: string[]) =>
  rows(db, `SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "${table}" ORDER BY rowid`);

/** The database is sound and search still works: the seeded typhoon story is found. */
function expectSound(db: DatabaseSync) {
  expect(rows(db, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([]);
  const triggers = rows(
    db,
    "SELECT name FROM sqlite_master WHERE name LIKE 'stories_fts_%' AND type = 'trigger'",
  );
  expect(triggers.map((t) => t.name).sort()).toEqual([
    'stories_fts_delete',
    'stories_fts_insert',
    'stories_fts_update',
  ]);
  expect(rows(db, "SELECT rowid FROM stories_fts WHERE stories_fts MATCH 'typhoon'")).toEqual([
    { rowid: 1 },
  ]);
}

/** Apply one migration to a seeded database. Every old column of every old row must survive. */
function upgrade(migration: string, db = databaseBefore(migration)) {
  const old = Object.fromEntries(
    tablesTouched.map((table) => {
      const columns = rows(db, `PRAGMA table_info("${table}")`).map((c) => String(c.name));
      return [table, { columns, rows: snapshotOf(db, table, columns) }];
    }),
  );
  applyMigrations(db, [migration]);
  for (const table of tablesTouched) {
    expect(snapshotOf(db, table, old[table].columns), table).toEqual(old[table].rows);
  }
  expectSound(db);
  return db;
}

describe('0019: story revisions, feed indexes and reader columns', () => {
  const migration = '0019_story_revision_feed_and_reader.sql';

  it('is a pure addition, so the search triggers on stories survive', () => {
    expect(files).toContain(migration);
    const sql = readFileSync(migrationsDir + migration, 'utf8');
    expect(sql).not.toMatch(/\b(DROP|RENAME)\b/i);
    expect(sql).not.toMatch(/\bCREATE\s+TABLE\b/i);
  });

  it('keeps every existing row and gives it the right defaults', () => {
    const db = upgrade(migration);
    expect(rows(db, 'SELECT revision, creation_key FROM stories')).toEqual([
      { revision: 1, creation_key: null },
      { revision: 1, creation_key: null },
    ]);
    expect(
      rows(db, 'SELECT background_color, background_id, page_turn, audio_key FROM issues'),
    ).toEqual([
      { background_color: '#181716', background_id: null, page_turn: 'flip', audio_key: null },
    ]);
  });

  it('keeps full-text search in step with edits, and revision bumps do not touch it', () => {
    const db = upgrade(migration);
    const hits = (term: string) =>
      rows(db, 'SELECT rowid FROM stories_fts WHERE stories_fts MATCH ?', term).map((r) => r.rowid);

    expect(hits('typhoon')).toEqual([1]);
    expect(hits('volunteers')).toEqual([1]);

    db.exec("UPDATE stories SET title = 'Flood relief reaches Tacloban' WHERE id = 1");
    expect(hits('typhoon')).toEqual([]);
    expect(hits('flood')).toEqual([1]);

    db.exec('UPDATE stories SET revision = revision + 1');
    expect(hits('flood')).toEqual([1]);
    expect(rows(db, 'SELECT count(*) AS n FROM stories_fts')).toEqual([{ n: 2 }]);

    db.exec(
      "INSERT INTO stories (section_id, title, slug, body) VALUES (1, 'Fresh news', 'fresh', '{\"text\":\"lantern\"}')",
    );
    expect(hits('lantern')).toHaveLength(1);
    db.exec("DELETE FROM stories WHERE slug = 'fresh'");
    expect(hits('lantern')).toEqual([]);
  });

  it('allows many stories without a key, but never two with the same key', () => {
    const db = migratedDb();
    const add = (slug: string, key: string | null) =>
      db
        .prepare(
          "INSERT INTO stories (section_id, title, slug, body, creation_key) VALUES (1, 't', ?, '{}', ?)",
        )
        .run(slug, key);
    add('a', null);
    add('b', null);
    add('c', 'retry-1');
    expect(() => add('d', 'retry-1')).toThrow(/UNIQUE constraint failed: stories.creation_key/);
  });

  it('gives each issue its own soundtrack, and protects a background that is in use', () => {
    const db = migratedDb();
    db.exec(`
      INSERT INTO media (key, kind, mime, bytes) VALUES
        ('issues/a.pdf', 'pdf', 'application/pdf', 1),
        ('issues/bg.webp', 'image', 'image/webp', 1);
    `);
    const add = (slug: string, audio: string | null, background: number | null) =>
      db
        .prepare(
          `INSERT INTO issues (kind, title, slug, published_on, pdf_id, audio_key, background_id)
           VALUES ('special', 'T', ?, '2026-01-01', 1, ?, ?)`,
        )
        .run(slug, audio, background);
    add('one', 'audio/one.mp3', 2);
    add('silent', null, null);
    add('also-silent', null, null);
    expect(() => add('two', 'audio/one.mp3', null)).toThrow(
      /UNIQUE constraint failed: issues.audio_key/,
    );
    expect(() => db.exec('DELETE FROM media WHERE id = 2')).toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  // This only pins which indexes exist. Whether the real feed queries use them depends on their
  // actual SQL (the live filter, the sections join), so that belongs in the query tests.
  it('creates the feed, kind and edit-order indexes', () => {
    const db = migratedDb();
    expect(indexColumns(db, 'stories_published_order')).toEqual(['published_at', 'id']);
    expect(indexColumns(db, 'stories_kind_feed')).toEqual(['kind', 'published_at', 'id']);
    expect(indexColumns(db, 'stories_edit_order')).toEqual(['updated_at', 'id']);
  });
});

describe('0020: section feed index', () => {
  const migration = '0020_section_feed_by_date.sql';
  const storyIndexes = (db: DatabaseSync) =>
    rows(db, 'PRAGMA index_list(stories)')
      .map((i) => String(i.name))
      .sort();

  it('only drops and creates indexes', () => {
    const sql = readFileSync(migrationsDir + migration, 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) {
      expect(statement.trim()).toMatch(/^(DROP INDEX|CREATE (UNIQUE )?INDEX) [^;]*;?$/);
    }
  });

  it('leads with the section, then newest first, and keeps every row and other index', () => {
    const db = databaseBefore(migration);
    expect(indexColumns(db, 'stories_section_feed')).toEqual([
      'section_id',
      'status',
      'published_at',
    ]);
    const indexes = storyIndexes(db);
    upgrade(migration, db);
    expect(indexColumns(db, 'stories_section_feed')).toEqual([
      'section_id',
      'published_at',
      'id',
      'status',
    ]);
    expect(storyIndexes(db)).toEqual(indexes);
  });
});

describe('upgrading from 0018', () => {
  it('keeps search and the database sound after each later migration', () => {
    const later = files.slice(files.indexOf('0019_story_revision_feed_and_reader.sql'));
    const db = databaseBefore(later[0]);
    for (const migration of later) {
      applyMigrations(db, [migration]);
      expectSound(db);
    }
  });
});

describe('0028–0029: replace event tags and preserve plan arrays', () => {
  const repair = '0029_preserve_plan_arrays.sql';
  it('groups single tags per project without changing unrelated draft data or picking between labels', () => {
    const migration = '0028_convert_single_event_tags.sql';
    const db = databaseBefore(migration);
    const draft = {
      rowId: 'a',
      tags: ['Dance Dayo'],
      requirements: 'Keep this',
      reviewerIds: [400],
    };
    const multi = { rowId: 'b', tags: ['Dance Dayo', 'Music'] };
    const other = { rowId: 'c', title: 'Standalone' };
    db.exec(`
      INSERT INTO editors(id,name,email) VALUES (400,'Editor','editor@example.test');
      INSERT INTO newsroom_projects(id,name,prefix,year,logo,default_time,member_ids,reviewer_ids,columns)
        VALUES (400,'Daily','DA','2026','torch','18:00','[]','[]','[]'),
               (401,'Annual','AN','2026','torch','18:00','[]','[]','[]');
      INSERT INTO newsroom_tickets(project_id,number,key,title,type,requirements,stage,location,assignees,reviewer_ids,updated_at,tags)
        VALUES (400,1,'DA-1','Coverage','News','','todo','','[]','[]','2026-10-29T00:00:00.000Z','["Dance Dayo"]'),
               (401,1,'AN-1','Video','News','','todo','','[]','[]','2026-10-29T00:00:00.000Z','["Dance Dayo"]');
      INSERT INTO newsroom_plans(project_id,title,month,document,version,updated_at,person_id)
        VALUES (400,'February','2027-02','${JSON.stringify({ rows: [draft, multi, other] })}',1,'2027-02-01T00:00:00Z',400);
    `);
    applyMigrations(db, [migration, repair]);
    const tickets = rows(db, 'SELECT event_id FROM newsroom_tickets ORDER BY project_id');
    expect(tickets[0].event_id).toBeTypeOf('number');
    expect(tickets[0].event_id).not.toEqual(tickets[1].event_id);
    expect(rows(db, 'SELECT id FROM newsroom_project_events')).toHaveLength(2);
    const [{ document }] = rows(db, 'SELECT document FROM newsroom_plans');
    expect(JSON.parse(String(document))).toEqual({
      rows: [{ ...draft, eventId: tickets[0].event_id }, multi, other],
    });
    db.close();
  });

  it('repairs double-encoded rows and tabs in plans and versions without rewriting valid documents', () => {
    const db = databaseBefore(repair);
    const plan = { rows: [{ rowId: 'one', title: 'Keep me' }], tabs: [], notes: 'Keep this' };
    const encoded = JSON.stringify({
      ...plan,
      rows: JSON.stringify(plan.rows),
      tabs: JSON.stringify(plan.tabs),
    });
    const valid = JSON.stringify(plan, null, 2);
    db.exec(`
      INSERT INTO editors(id,name,email) VALUES (400,'Editor','editor@example.test');
      INSERT INTO newsroom_projects(id,name,prefix,year,logo,default_time,member_ids,reviewer_ids,columns)
        VALUES (400,'Daily','DA','2026','torch','18:00','[]','[]','[]');
      INSERT INTO newsroom_plans(id,project_id,title,month,document,version,updated_at,person_id)
        VALUES (1,400,'February','2027-02','${encoded}',2,'2027-02-01T00:00:00Z',400);
      INSERT INTO newsroom_versions(plan_id,project_id,title,month,document,version,updated_at,person_id)
        VALUES (1,400,'February','2027-02','${valid}',1,'2027-02-01T00:00:00Z',400),
               (1,400,'February','2027-02','${encoded}',2,'2027-02-01T00:00:00Z',400);
    `);
    applyMigrations(db, [repair]);
    const versions = rows(db, 'SELECT document FROM newsroom_versions ORDER BY version');
    expect(versions[0].document).toBe(valid);
    expect(JSON.parse(String(versions[1].document))).toEqual(plan);
    expect(JSON.parse(String(rows(db, 'SELECT document FROM newsroom_plans')[0].document))).toEqual(
      plan,
    );
    db.close();
  });
});
