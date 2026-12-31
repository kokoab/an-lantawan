import { DatabaseSync } from 'node:sqlite';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { toFtsQuery } from '../../core/search/query';
import { stories } from '../schema';
import { testDb } from '../test-db';
import { getHomepage } from './home';
import { hasPublishedLetters, listLetters } from './letters';
import { once, requestPrompt } from './page-data';
import {
  getSection,
  getTagBySlug,
  listNewest,
  listStories,
  listStoriesBy,
  listStoriesByTag,
  searchStories,
} from './stories';
import { getStoryPage, getStoryPreview, listBesideStory } from './story-page';

/**
 * The public feed on a realistic newsroom: 10,000 stories in nested sections, with ties,
 * drafts, archived and not-yet-live stories mixed in. These run the real query functions and
 * look at the SQL they send, so a plan that reads and sorts a whole section fails here.
 * Every check runs twice, because D1 may or may not have `ANALYZE` statistics.
 */

const NOW = Math.floor(Date.now() / 1000);
const SECTION = {
  news: 1,
  opinion: 2,
  features: 3,
  sports: 4,
  sciTech: 5,
  editorial: 6,
  column: 7,
  campus: 8,
  old: 9,
};
const FEATURES = [SECTION.features, SECTION.sciTech];
const OPINION = [SECTION.opinion, SECTION.editorial, SECTION.column];

interface Row {
  id: number;
  section_id: number;
  kind: string;
  status: string;
  published_at: number | null;
  slug: string;
  title: string;
}
const isLive = (s: Row) =>
  s.status === 'published' ||
  (s.status === 'scheduled' && s.published_at !== null && s.published_at <= NOW);
const byNewest = (a: Row, b: Row) => (b.published_at ?? 0) - (a.published_at ?? 0) || b.id - a.id;

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function choose<T>(rand: () => number, options: Array<[T, number]>): T {
  const point = rand() * options.reduce((sum, [, weight]) => sum + weight, 0);
  let reached = 0;
  for (const [value, weight] of options) {
    reached += weight;
    if (point < reached) return value;
  }
  return options[0][0];
}

/** Stories nobody but editors may see, newest of all, so a leak would show at the top. */
const HIDDEN = [
  {
    slug: 'hidden-draft',
    section: SECTION.features,
    kind: 'explainer',
    status: 'draft',
    at: NOW - 1,
  },
  {
    slug: 'hidden-archived',
    section: SECTION.sciTech,
    kind: 'letter',
    status: 'archived',
    at: NOW - 2,
  },
  {
    slug: 'hidden-later',
    section: SECTION.editorial,
    kind: 'opinion',
    status: 'scheduled',
    at: NOW + 7200,
  },
  { slug: 'hidden-news', section: SECTION.news, kind: 'article', status: 'draft', at: NOW - 3 },
];
const SCHEDULED_AND_DUE = {
  slug: 'due-scheduled',
  section: SECTION.sciTech,
  kind: 'article',
  status: 'scheduled',
  at: NOW - 4,
};

function seedNewsroom(sqlite: DatabaseSync) {
  const rand = random(2026);
  sqlite.exec(`
    INSERT INTO sections (id, name, slug, parent_id, sort) VALUES
      (6, 'Editorial', 'editorial', 2, 1), (7, 'Column', 'column', 2, 2), (8, 'Campus', 'campus', 1, 1);
    INSERT INTO sections (id, name, slug, parent_id, sort, archived_at) VALUES
      (9, 'Old', 'old', 1, 2, unixepoch());`);
  const insert = (sql: string) => sqlite.prepare(sql);
  const addMedia = insert(
    `INSERT INTO media (key, kind, mime, bytes, width, height) VALUES (?, 'image', 'image/jpeg', 1000, 800, 600)`,
  );
  const addPerson = insert('INSERT INTO people (name, slug) VALUES (?, ?)');
  const addTag = insert('INSERT INTO tags (name, slug) VALUES (?, ?)');
  const addStory =
    insert(`INSERT INTO stories (section_id, kind, status, title, slug, dek, body, cover_id, published_at)
    VALUES (?, ?, ?, ?, ?, 'dek', ?, ?, ?)`);
  const addAuthor = insert(
    `INSERT INTO story_authors (story_id, person_id, role, sort) VALUES (?, ?, 'writer', 0)`,
  );
  const addStoryTag = insert('INSERT INTO story_tags (story_id, tag_id) VALUES (?, ?)');
  const body = (topic: number) =>
    JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: `topic${topic} campus` }] }],
    });

  sqlite.exec('BEGIN');
  const mediaIds: number[] = [];
  const writerIds: number[] = [];
  const tagIds: number[] = [];
  for (let i = 0; i < 200; i++)
    mediaIds.push(Number(addMedia.run(`uploads/${i}.jpg`).lastInsertRowid));
  for (let i = 0; i < 120; i++)
    writerIds.push(Number(addPerson.run(`Writer ${i}`, `writer-${i}`).lastInsertRowid));
  for (let i = 0; i < 40; i++)
    tagIds.push(Number(addTag.run(`Tag ${i}`, `tag-${i}`).lastInsertRowid));
  let previous = NOW - 10_000 * 30_000;
  for (let i = 0; i < 10_000; i++) {
    const section = choose(rand, [
      [SECTION.news, 22],
      [SECTION.campus, 15],
      [SECTION.sports, 15],
      [SECTION.features, 8],
      [SECTION.sciTech, 7],
      [SECTION.opinion, 6],
      [SECTION.editorial, 4],
      [SECTION.column, 5],
    ]);
    const opinionSection = OPINION.includes(section);
    const kind = opinionSection
      ? section === SECTION.editorial
        ? 'editorial'
        : 'opinion'
      : choose(rand, [
          ['article', 82],
          ['photo', 6],
          ['explainer', 5],
          ['video', 3],
          ['letter', 2],
          ['cartoon', 2],
        ]);
    const status = choose(rand, [
      ['published', 95.2],
      ['draft', 2],
      ['archived', 2],
      ['scheduled', 0.5],
      ['due', 0.3],
    ]);
    // Dates run forward with the ID, with some backdating and some stories sharing a time.
    let at =
      NOW - (10_000 - i) * 30_000 + (rand() < 0.2 ? Math.floor((rand() - 0.5) * 600_000) : 0);
    if (i % 40 === 0 && i > 0) at = previous;
    previous = at;
    const stored = status === 'draft' ? null : status === 'scheduled' ? NOW + 86_400 : at;
    const row = addStory.run(
      section,
      kind,
      status === 'due' ? 'scheduled' : status,
      `Story ${i} topic${i % 40}`,
      `story-${i}`,
      body(i % 40),
      rand() < 0.5 ? mediaIds[Math.floor(rand() * 200)] : null,
      stored,
    );
    const id = Number(row.lastInsertRowid);
    addAuthor.run(id, writerIds[Math.floor(rand() * 120)]);
    addStoryTag.run(id, tagIds[i % 40]);
  }
  for (const h of [...HIDDEN, SCHEDULED_AND_DUE]) {
    addStory.run(h.section, h.kind, h.status, `${h.slug} topic1`, h.slug, body(1), null, h.at);
  }
  sqlite.exec('COMMIT');
}

type Step = { id: number; parent: number; detail: string };

/** Lists every statement the queries send, and how SQLite plans to run each one. */
function watch(sqlite: DatabaseSync) {
  const prepare = DatabaseSync.prototype.prepare;
  let sent: string[] = [];
  sqlite.prepare = ((sql: string) => {
    if (!sql.startsWith('SELECT changes()')) sent.push(sql);
    return prepare.call(sqlite, sql);
  }) as typeof sqlite.prepare;
  const explain = (sql: string) =>
    prepare.call(sqlite, `EXPLAIN QUERY PLAN ${sql}`).all() as Step[];
  return {
    /** Runs `work` and returns the plan of each statement it sent. */
    async plans(work: () => Promise<unknown>) {
      sent = [];
      await work();
      return sent.map((sql) => ({ sql, steps: explain(sql) }));
    },
  };
}
type Plans = Awaited<ReturnType<ReturnType<typeof watch>['plans']>>;
const sorts = (plans: Plans, nested: boolean) =>
  plans.flatMap((p) =>
    p.steps.filter((s) => /TEMP B-TREE/.test(s.detail) && (s.parent !== 0) === nested),
  );
const pageIds = (list: { lead: { id: number } | null; grid: Array<{ id: number }> }) =>
  [...(list.lead ? [list.lead] : []), ...list.grid].map((s) => s.id);
const details = (plans: Plans) => plans.flatMap((p) => p.steps.map((s) => s.detail)).join('\n');

describe.each([
  ['without ANALYZE statistics', false],
  ['with ANALYZE statistics', true],
])('the public feed at 10,000 stories, %s', (_label, analyze) => {
  const { db, sqlite } = testDb();
  const all: Row[] = [];
  const watcher = watch(sqlite);
  const live = () => all.filter(isLive).sort(byNewest);
  const idOf = (table: 'people' | 'tags', slug: string) =>
    (sqlite.prepare(`SELECT id FROM ${table} WHERE slug = ?`).get(slug) as { id: number }).id;
  const writerId = () => idOf('people', 'writer-0');
  const tagId = () => idOf('tags', 'tag-7');
  const ids = (list: Array<{ id: number }>) => list.map((s) => s.id);

  beforeAll(() => {
    seedNewsroom(sqlite);
    if (analyze) sqlite.exec('ANALYZE');
    all.push(
      ...(sqlite
        .prepare('SELECT id, section_id, kind, status, published_at, slug, title FROM stories')
        .all() as unknown as Row[]),
    );
  }, 60_000);

  describe('plans', () => {
    it('reads the newest stories from the date index, with the join to sections and covers', async () => {
      const plans = await watcher.plans(async () => {
        await listNewest(db, { limit: 6 });
        await listNewest(db, {
          limit: 9,
          exclude: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
        });
        await listStories(db, { sectionIds: [], page: 2, perPage: 9 });
      });
      expect(sorts(plans, true).concat(sorts(plans, false))).toEqual([]);
      expect(details(plans)).toContain('stories_published_order');
    });

    it('reads one kind from the kind index', async () => {
      const plans = await watcher.plans(async () => {
        await listNewest(db, { where: eq(stories.kind, 'explainer'), limit: 3 });
        await hasPublishedLetters(db);
        await listLetters(db, { filter: 'all', page: 1, perPage: 9 });
        await listLetters(db, { filter: 'anonymous', page: 1, perPage: 9 });
        await listStories(db, { sectionIds: [], kind: 'explainer', page: 1, perPage: 9 });
      });
      expect(sorts(plans, true).concat(sorts(plans, false))).toEqual([]);
      expect(details(plans)).toContain('stories_kind_feed');
    });

    it('reads one section from its index without sorting the section', async () => {
      const plans = await watcher.plans(async () => {
        await listNewest(db, { sectionIds: [SECTION.news], limit: 5 });
        await listStories(db, { sectionIds: [SECTION.sports], page: 1, perPage: 9 });
        await listStories(db, { sectionIds: [SECTION.sports], page: 3, perPage: 9 });
      });
      expect(sorts(plans, true).concat(sorts(plans, false))).toEqual([]);
    });

    it('reads a family of sections one ordered section at a time, sorting only the few it joins', async () => {
      const plans = await watcher.plans(async () => {
        await listNewest(db, { sectionIds: FEATURES, exclude: [1, 2, 3], limit: 3 });
        await listNewest(db, { sectionIds: OPINION, limit: 7 });
        await listStories(db, { sectionIds: [SECTION.news, SECTION.campus], page: 2, perPage: 9 });
        await listBesideStory(db, { id: 1, section: { id: SECTION.opinion, childIds: [6, 7] } });
      });
      // Inside each section's list nothing is sorted: it comes ordered from the index.
      expect(sorts(plans, true)).toEqual([]);
      // The rows from every section are then ordered: a handful, never a whole section.
      expect(details(plans)).toContain('LIST SUBQUERY');
    });

    it('ranks each search match once, without a lookup per row', async () => {
      const plans = await watcher.plans(async () => {
        await searchStories(db, { fts: '"s"*', sectionIds: [], page: 1, perPage: 9 });
        await searchStories(db, {
          fts: '"topic7"*',
          sectionIds: [SECTION.news],
          page: 2,
          perPage: 9,
        });
      });
      expect(details(plans)).not.toMatch(/CORRELATED/);
      for (const p of plans) {
        expect(p.steps.filter((s) => /VIRTUAL TABLE INDEX/.test(s.detail))).toHaveLength(1);
      }
    });

    it('starts people and tag pages from the credit and tag indexes, not a scan of stories', async () => {
      const plans = await watcher.plans(async () => {
        await listStoriesBy(db, writerId(), { page: 1, perPage: 9 });
        await listStoriesByTag(db, tagId(), { page: 1, perPage: 9 });
      });
      expect(details(plans)).toContain('story_authors_person');
      expect(details(plans)).toContain('story_tags_tag');
      expect(details(plans)).not.toMatch(/SCAN stories(?! USING COVERING)/);
    });
  });

  describe('what readers see', () => {
    it('lists live stories newest first, with the ID breaking ties, and never anything hidden', async () => {
      const expected = live();
      expect(ids(await listNewest(db, { limit: 40 }))).toEqual(ids(expected.slice(0, 40)));
      const titles = (await listNewest(db, { limit: 6 })).map((s) => s.title);
      expect(titles.join(' ')).toContain('due-scheduled');
      expect(titles.join(' ')).not.toMatch(/hidden-/);
    });

    it('skips the stories already on the page', async () => {
      const first = await listNewest(db, { limit: 6 });
      const next = await listNewest(db, { exclude: ids(first), limit: 9 });
      expect(ids(next)).toEqual(ids(live().slice(6, 15)));
    });

    it('lists a section family the same as filtering every live story', async () => {
      for (const [family, limit] of [
        [FEATURES, 3],
        [OPINION, 7],
        [[SECTION.news], 10],
        [[SECTION.news, SECTION.campus, SECTION.sports], 25],
      ] as const) {
        const expected = live().filter((s) => family.includes(s.section_id));
        expect(ids(await listNewest(db, { sectionIds: [...family], limit }))).toEqual(
          ids(expected.slice(0, limit)),
        );
      }
    });

    it('pages a family without repeating or skipping a story', async () => {
      const expected = live().filter((s) => FEATURES.includes(s.section_id));
      const seen: number[] = [];
      for (let page = 1; page <= 4; page++) {
        const list = await listStories(db, { sectionIds: FEATURES, page, perPage: 9 });
        expect(list.total).toBe(expected.length);
        seen.push(...pageIds(list));
      }
      // The first page holds a lead and nine more; each later page holds nine.
      expect(seen).toHaveLength(10 + 9 * 3);
      expect(seen).toEqual(ids(expected.slice(0, seen.length)));
    });

    it('lists one kind, letters and explainers, without hidden stories', async () => {
      const explainers = live().filter((s) => s.kind === 'explainer');
      const list = await listStories(db, {
        sectionIds: [],
        kind: 'explainer',
        page: 1,
        perPage: 9,
      });
      expect(list.total).toBe(explainers.length);
      expect(pageIds(list)).toEqual(ids(explainers.slice(0, 10)));
      expect(await hasPublishedLetters(db)).toBe(true);
      const letters = await listLetters(db, { filter: 'all', page: 1, perPage: 9 });
      expect(letters.total).toBe(live().filter((s) => s.kind === 'letter').length);
      expect(letters.letters.map((l) => l.id)).toEqual(
        ids(
          live()
            .filter((s) => s.kind === 'letter')
            .slice(0, 9),
        ),
      );
    });

    it('lists a person’s and a tag’s stories newest first', async () => {
      const writer = sqlite
        .prepare(`SELECT story_id AS id FROM story_authors WHERE person_id = ${writerId()}`)
        .all() as Array<{ id: number }>;
      const byWriter = live().filter((s) => writer.some((w) => w.id === s.id));
      const work = await listStoriesBy(db, writerId(), { page: 1, perPage: 9 });
      expect(work.total).toBe(byWriter.length);
      expect(ids(work.stories)).toEqual(ids(byWriter.slice(0, 9)));

      const tag = await getTagBySlug(db, 'tag-7');
      expect(tag?.name).toBe('Tag 7');
      const tagged = live().filter((s) => / topic7$/.test(s.title));
      const list = await listStoriesByTag(db, tag?.id ?? 0, { page: 1, perPage: 9 });
      expect(list.total).toBe(tagged.length);
      expect(ids(list.stories)).toEqual(ids(tagged.slice(0, 9)));
      expect(await getTagBySlug(db, 'no-such-tag')).toBeNull();
    });

    it('searches live stories only, best match first and then newest, page after page', async () => {
      const matching = live().filter((s) => / topic7$/.test(s.title));
      const first = await searchStories(db, {
        fts: toFtsQuery('topic7') ?? '',
        sectionIds: [],
        page: 1,
        perPage: 9,
      });
      expect(first.total).toBe(matching.length);
      expect(ids(first.stories)).toEqual(ids(matching.slice(0, 9)));
      const second = await searchStories(db, {
        fts: toFtsQuery('topic7') ?? '',
        sectionIds: [],
        page: 2,
        perPage: 9,
      });
      expect(ids(second.stories)).toEqual(ids(matching.slice(9, 18)));

      const inNews = matching.filter((s) => s.section_id === SECTION.news);
      const filtered = await searchStories(db, {
        fts: toFtsQuery('topic7') ?? '',
        sectionIds: [SECTION.news],
        page: 1,
        perPage: 9,
      });
      expect(filtered.total).toBe(inNews.length);
      expect(ids(filtered.stories)).toEqual(ids(inNews.slice(0, 9)));

      const everything = await searchStories(db, {
        fts: toFtsQuery('story') ?? '',
        sectionIds: [],
        page: 1,
        perPage: 9,
      });
      const withStory = live().filter((s) => /^Story /.test(s.title));
      expect(everything.total).toBe(withStory.length);
      expect(ids(everything.stories)).toEqual(ids(withStory.slice(0, 9)));
    });

    it('opens a live story by its address, and nothing hidden', async () => {
      for (const h of HIDDEN) expect(await getStoryPage(db, h.slug)).toBeNull();
      const due = await getStoryPage(db, SCHEDULED_AND_DUE.slug);
      expect(due?.section).toMatchObject({
        slug: 'sci-tech',
        parentSlug: 'features',
        childIds: [],
      });
      const features = await getStoryPage(
        db,
        live().find((s) => s.section_id === SECTION.features)?.slug ?? '',
      );
      expect(features?.section).toMatchObject({
        parentSlug: 'features',
        childIds: [SECTION.sciTech],
      });
      const news = await getStoryPage(
        db,
        live().find((s) => s.section_id === SECTION.news)?.slug ?? '',
      );
      // Campus is a live subsection of News; Old is archived and so left out.
      expect(news?.section.childIds).toEqual([SECTION.campus]);
    });

    it('lets an editor preview hidden stories by ID without exposing them by slug', async () => {
      for (const h of HIDDEN) {
        const row = all.find((s) => s.slug === h.slug) as Row;
        expect(await getStoryPreview(db, row.id)).toMatchObject({ slug: h.slug, status: h.status });
        expect(await getStoryPage(db, row.slug)).toBeNull();
      }
    });

    it('uses at most ten queries for a complete article with all related lists', async () => {
      for (const section of [SECTION.news, SECTION.opinion]) {
        const slug = live().find((s) => s.section_id === section)?.slug ?? '';
        const plans = await watcher.plans(async () => {
          const story = await getStoryPage(db, slug);
          if (!story) throw new Error('Expected a live story');
          await listBesideStory(db, story);
        });
        expect(plans.length).toBeLessThanOrEqual(10);
      }
    });

    it('shows the latest and the same-section stories beside an article, not the article', async () => {
      const story = live().find((s) => s.section_id === SECTION.opinion) as Row;
      const beside = await listBesideStory(db, {
        id: story.id,
        section: { id: SECTION.opinion, childIds: [6, 7] },
      });
      expect(ids(beside.latest)).toEqual(
        ids(
          live()
            .filter((s) => s.id !== story.id)
            .slice(0, 5),
        ),
      );
      expect(ids(beside.next)).toEqual(
        ids(
          live()
            .filter(
              (s) =>
                s.id !== story.id &&
                !ids(beside.latest).includes(s.id) &&
                OPINION.includes(s.section_id),
            )
            .slice(0, 3),
        ),
      );
      const seen = [story.id, ...ids(beside.latest), ...ids(beside.next)];
      expect(beside.desks.map((d) => d.slug)).toEqual(['sports', 'features']);
      for (const desk of beside.desks) {
        const sections = desk.slug === 'sports' ? [SECTION.sports] : FEATURES;
        const expected = live()
          .filter((s) => sections.includes(s.section_id) && !seen.includes(s.id))
          .slice(0, 2);
        expect(ids(desk.items)).toEqual(ids(expected));
        seen.push(...ids(desk.items));
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(beside.issues).toEqual([]);
    });

    it('finds a section with its live subsections only', async () => {
      const news = await getSection(db, 'news');
      expect(news?.children.map((c) => c.slug)).toEqual(['campus']);
      expect((await getSection(db, 'features'))?.children.map((c) => c.slug)).toEqual(['sci-tech']);
      expect(await getSection(db, 'sci-tech')).toMatchObject({
        parentId: SECTION.features,
        children: [],
      });
      expect(await getSection(db, 'old')).toBeNull();
      expect(await getSection(db, 'no-such-section')).toBeNull();
    });
  });

  describe('the homepage', () => {
    /** The page's rules, written out from the data rather than from the queries. */
    function expectedHome(pinnedId: number | null) {
      const everything = live();
      const pinned = pinnedId ? (everything.find((s) => s.id === pinnedId) ?? null) : null;
      const pool = everything.filter((s) => s.id !== pinned?.id);
      const lead = pinned ?? pool[0];
      const rest = pool.filter((s) => s.id !== lead.id);
      const latest = rest.slice(0, 5);
      const seen = new Set([lead, ...latest].map((s) => s.id));
      const take = (list: Row[], count: number) => {
        const out = list.filter((s) => !seen.has(s.id)).slice(0, count);
        for (const s of out) seen.add(s.id);
        return ids(out);
      };
      const coverage = everything.filter((s) => s.kind !== 'explainer');
      return {
        lead: lead.id,
        latest: ids(latest),
        cartoons: [],
        news: take(
          coverage.filter((s) => [SECTION.news, SECTION.campus].includes(s.section_id)),
          3,
        ),
        features: take(
          coverage.filter((s) => FEATURES.includes(s.section_id)),
          4,
        ),
        sports: take(
          coverage.filter((s) => s.section_id === SECTION.sports),
          4,
        ),
        opinion: take(
          coverage.filter((s) => OPINION.includes(s.section_id)),
          3,
        ),
        explainers: take(
          everything.filter((s) => s.kind === 'explainer'),
          1,
        ),
      };
    }
    const shape = (home: Awaited<ReturnType<typeof getHomepage>>) => ({
      lead: home.lead?.id,
      latest: ids(home.latest),
      cartoons: ids(home.cartoons),
      news: ids(home.news),
      features: ids(home.features),
      sports: ids(home.sports),
      opinion: ids(home.opinion),
      explainers: ids(home.explainers),
    });
    const hiddenId = (slug: string) => all.find((s) => s.slug === slug)?.id ?? 0;

    it.each([
      ['nothing pinned', () => null],
      ['an old story pinned', () => live()[400].id],
      ['the newest story pinned', () => live()[0].id],
      ['a story pinned that is also in Latest', () => live()[3].id],
      ['a draft pinned', () => hiddenId('hidden-draft')],
      ['a scheduled story pinned that is not live yet', () => hiddenId('hidden-later')],
    ])('puts each story in one block, in page order, with %s', async (_name, pin) => {
      const pinnedId = pin();
      const home = await getHomepage(db, { pinnedId });
      expect(shape(home)).toEqual(expectedHome(pinnedId));
      const shown = [
        home.lead?.id,
        ...ids(home.latest),
        ...ids(home.cartoons),
        ...ids(home.news),
        ...ids(home.sports),
        ...ids(home.features),
        ...ids(home.opinion),
        ...ids(home.explainers),
      ];
      expect(new Set(shown).size).toBe(shown.length);
    });

    it('uses only live, illustrated opinion cartoons and reserves the pin and Latest', async () => {
      sqlite.exec('SAVEPOINT cartoons');
      try {
        sqlite.exec(
          `UPDATE stories SET cartoon_on_top = 1, cover_id = 1 WHERE id % 2 = 0 OR slug = 'hidden-later'`,
        );
        const candidates = live().filter((s) => OPINION.includes(s.section_id) && s.id % 2 === 0);
        const pinnedId = candidates[7].id;
        const withoutCover = candidates[5].id;
        sqlite.prepare('UPDATE stories SET cover_id = NULL WHERE id = ?').run(withoutCover);
        const home = await getHomepage(db, { pinnedId });
        const skip = new Set([pinnedId, withoutCover, ...ids(home.latest)]);
        expect(ids(home.cartoons)).toEqual(
          ids(candidates.filter((s) => !skip.has(s.id)).slice(0, 3)),
        );
        expect(home.cartoons.every((s) => s.cover && !ids(home.opinion).includes(s.id))).toBe(true);
      } finally {
        sqlite.exec('ROLLBACK TO cartoons; RELEASE cartoons');
      }
    });

    it('requires editorial confirmation for imported covers and reserves explainers for their desk', async () => {
      sqlite.exec('SAVEPOINT imported');
      try {
        const candidates = live()
          .slice(6)
          .filter((s) => OPINION.includes(s.section_id));
        const [graphic, cartoon, explainer] = candidates;
        const imported = sqlite.prepare(
          'UPDATE stories SET cartoon_on_top = 1, cover_id = 1, wp_id = id WHERE id = ?',
        );
        for (const s of [graphic, cartoon, explainer]) imported.run(s.id);
        const tagId = sqlite
          .prepare("INSERT INTO tags (name,slug) VALUES ('Editorial cartoon','editorial-cartoon')")
          .run().lastInsertRowid;
        for (const s of [cartoon, explainer])
          sqlite.prepare('INSERT INTO story_tags (story_id,tag_id) VALUES (?,?)').run(s.id, tagId);
        sqlite.prepare("UPDATE stories SET kind = 'explainer' WHERE id = ?").run(explainer.id);
        const home = await getHomepage(db);
        expect(ids(home.cartoons)).toEqual([cartoon.id]);
        const section = { id: SECTION.opinion, childIds: [6, 7], parentSlug: 'opinion' };
        const beside = await listBesideStory(db, { id: graphic.id, section });
        expect(ids(beside.cartoons)).toEqual([cartoon.id]);
        expect(ids(beside.next)).not.toContain(cartoon.id);
        expect((await listBesideStory(db, { id: cartoon.id, section })).cartoons).toEqual([]);
        expect(
          (await listBesideStory(db, { id: 1, section: { id: SECTION.news, childIds: [] } }))
            .cartoons,
        ).toEqual([]);
        expect(ids(home.opinion)).not.toContain(explainer.id);
      } finally {
        sqlite.exec('ROLLBACK TO imported; RELEASE imported');
      }
    });

    it('keeps the shelf empty until there are published covers, then returns the newest four', async () => {
      expect((await getHomepage(db)).shelf).toEqual([]);
      sqlite.exec('SAVEPOINT shelf');
      try {
        const add =
          sqlite.prepare(`INSERT INTO issues(kind,title,slug,published_on,pdf_id,cover_id,archived_at)
          VALUES ('newsletter','Issue',?,?,1,?,?)`);
        for (let i = 1; i <= 5; i++) add.run(String(i), `2020-01-0${i}`, 2, null);
        add.run('future', '2999-01-01', 2, null);
        add.run('archived', '2021-01-01', 2, 123);
        add.run('no-cover', '2021-01-01', null, null);
        expect((await getHomepage(db)).shelf.map((i) => i.slug)).toEqual(['5', '4', '3', '2']);
      } finally {
        sqlite.exec('ROLLBACK TO shelf; RELEASE shelf');
      }
    });

    it('reads the pin from settings when the admin preview does not give one', async () => {
      const pinned = live()[250].id;
      sqlite
        .prepare(`INSERT INTO settings (key, value) VALUES ('home.pinned_story_id', ?)`)
        .run(String(pinned));
      try {
        expect((await getHomepage(db)).lead?.id).toBe(pinned);
      } finally {
        sqlite.prepare(`DELETE FROM settings WHERE key = 'home.pinned_story_id'`).run();
      }
    });

    it('sends few queries, none of which reads or sorts a whole section', async () => {
      const plans = await watcher.plans(() => getHomepage(db, { pinnedId: live()[400].id }));
      // One more than usual because the pinned story is not among the newest.
      expect(plans.length).toBeLessThanOrEqual(13);
      expect(sorts(plans, true)).toEqual([]);
      expect(plans.some((p) => p.steps.some((s) => /^SCAN stories$/.test(s.detail)))).toBe(false);
    });
  });
});

describe('data a layout and its page both need', () => {
  it('is read once per request, and not shared between requests', async () => {
    let reads = 0;
    const load = async () => ++reads;
    const request = new Request('https://example.test/');
    const [a, b] = await Promise.all([once(request, 'k', load), once(request, 'k', load)]);
    expect([a, b, reads]).toEqual([1, 1, 1]);
    expect(await once(new Request('https://example.test/'), 'k', load)).toBe(2);
    expect(await once(request, 'other', load)).toBe(3);
  });

  it('reads the open Sumat prompt with one query however often it is asked for', async () => {
    const { db, sqlite } = testDb();
    const watcher = watch(sqlite);
    const request = new Request('https://example.test/');
    const plans = await watcher.plans(async () => {
      const [layout, page] = await Promise.all([
        requestPrompt(db, request),
        requestPrompt(db, request),
      ]);
      expect(layout?.text).toBe('What do you want to say?');
      expect(page).toBe(layout);
    });
    expect(plans).toHaveLength(1);
  });
});
