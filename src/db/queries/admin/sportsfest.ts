import { and, asc, count, desc, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import { slugify } from '../../../core/slug';
import type { BracketMatch, BracketStage } from '../../../core/sportsfest/bracket';
import { categoryLabel } from '../../../core/sportsfest/display';
import type { Finish, MedalCount } from '../../../core/sportsfest/medals';
import { type Query, runBatch } from '../../batch';
import type { Db } from '../../client';
import {
  categories,
  events,
  matches,
  media,
  placements,
  sportsfests,
  sportsfestTribus,
  stageEntries,
  stages,
  tribus,
} from '../../schema';

/* Tribus */

export async function listAllTribus(db: Db) {
  return db
    .select({
      id: tribus.id,
      name: tribus.name,
      slug: tribus.slug,
      color: tribus.color,
      sort: tribus.sort,
      archivedAt: tribus.archivedAt,
      logoId: tribus.logoId,
      logoKey: media.key,
    })
    .from(tribus)
    .leftJoin(media, eq(media.id, tribus.logoId))
    .orderBy(asc(tribus.sort), asc(tribus.name));
}

export async function tribuSlugTaken(db: Db, slug: string, exceptId: number | null) {
  const [row] = await db.select({ id: tribus.id }).from(tribus).where(eq(tribus.slug, slug));
  return row !== undefined && row.id !== exceptId;
}

type TribuInput = Pick<typeof tribus.$inferInsert, 'name' | 'slug' | 'color' | 'sort' | 'logoId'>;

export async function createTribu(db: Db, input: TribuInput) {
  const [row] = await db.insert(tribus).values(input).returning({ id: tribus.id });
  return row.id;
}

export async function updateTribu(db: Db, id: number, input: TribuInput) {
  await db.update(tribus).set(input).where(eq(tribus.id, id));
}

/**
 * Saves several tribus at once, all or nothing. Changed URL names are parked first, so two
 * tribus can trade names in one save without tripping the unique index.
 */
export async function updateTribus(
  db: Db,
  rows: Array<{ id: number; input: TribuInput; slugChanged: boolean }>,
) {
  await runBatch(db, [
    ...rows
      .filter((r) => r.slugChanged)
      .map((r) =>
        db
          .update(tribus)
          .set({ slug: `__moving-${r.id}` })
          .where(eq(tribus.id, r.id)),
      ),
    ...rows.map((r) => db.update(tribus).set(r.input).where(eq(tribus.id, r.id))),
  ]);
}

export async function setTribuArchived(db: Db, id: number, archived: boolean) {
  await db
    .update(tribus)
    .set({ archivedAt: archived ? sql`(unixepoch())` : null })
    .where(eq(tribus.id, id));
}

/* Sportsfests */

export async function listSportsfestsAdmin(db: Db) {
  const [rows, counts] = await Promise.all([
    db.select().from(sportsfests).orderBy(desc(sportsfests.year)),
    db
      .select({ sportsfestId: events.sportsfestId, n: count() })
      .from(events)
      .groupBy(events.sportsfestId),
  ]);
  const byId = new Map(counts.map((c) => [c.sportsfestId, c.n]));
  return rows.map((r) => ({ ...r, events: byId.get(r.id) ?? 0 }));
}

export async function getSportsfestRow(db: Db, year: number) {
  const [row] = await db.select().from(sportsfests).where(eq(sportsfests.year, year)).limit(1);
  if (!row) return null;
  const joined = await db
    .select({ tribuId: sportsfestTribus.tribuId })
    .from(sportsfestTribus)
    .where(eq(sportsfestTribus.sportsfestId, row.id));
  return { ...row, tribuIds: joined.map((j) => j.tribuId) };
}

export async function yearTaken(db: Db, year: number, exceptId: number | null) {
  const [row] = await db
    .select({ id: sportsfests.id })
    .from(sportsfests)
    .where(eq(sportsfests.year, year));
  return row !== undefined && row.id !== exceptId;
}

type SportsfestInput = Pick<
  typeof sportsfests.$inferInsert,
  'year' | 'name' | 'theme' | 'status' | 'startsOn' | 'endsOn'
>;

/** Adds a Sportsfest with every current tribu taking part. */
export async function createSportsfest(db: Db, input: SportsfestInput) {
  const [row] = await db.insert(sportsfests).values(input).returning({ id: sportsfests.id });
  const current = await db.select({ id: tribus.id }).from(tribus).where(isNull(tribus.archivedAt));
  await runBatch(
    db,
    current.map((t) => db.insert(sportsfestTribus).values({ sportsfestId: row.id, tribuId: t.id })),
  );
  return row.id;
}

export async function updateSportsfest(
  db: Db,
  id: number,
  input: SportsfestInput,
  tribuIds: number[],
) {
  await runBatch(db, [
    db.update(sportsfests).set(input).where(eq(sportsfests.id, id)),
    db.delete(sportsfestTribus).where(eq(sportsfestTribus.sportsfestId, id)),
    ...tribuIds.map((tribuId) => db.insert(sportsfestTribus).values({ sportsfestId: id, tribuId })),
  ]);
}

/** Whether a tribu has results in a Sportsfest, so it can't be taken out of it. */
export async function tribusWithResults(db: Db, sportsfestId: number) {
  const rows = await db
    .selectDistinct({ tribuId: placements.tribuId })
    .from(placements)
    .innerJoin(categories, eq(categories.id, placements.categoryId))
    .innerJoin(events, eq(events.id, categories.eventId))
    .where(eq(events.sportsfestId, sportsfestId));
  return rows.map((r) => r.tribuId);
}

/* Events and categories */

export async function listEventsAdmin(db: Db, sportsfestId: number) {
  const [rows, cats] = await Promise.all([
    db.select().from(events).where(eq(events.sportsfestId, sportsfestId)).orderBy(asc(events.name)),
    db
      .select({
        eventId: categories.eventId,
        name: categories.name,
        groupName: categories.groupName,
        id: categories.id,
      })
      .from(categories)
      .innerJoin(events, eq(events.id, categories.eventId))
      .where(eq(events.sportsfestId, sportsfestId))
      .orderBy(asc(categories.sort), asc(categories.name)),
  ]);
  const medalled = await db
    .selectDistinct({ categoryId: placements.categoryId })
    .from(placements)
    .innerJoin(categories, eq(categories.id, placements.categoryId))
    .innerJoin(events, eq(events.id, categories.eventId))
    .where(eq(events.sportsfestId, sportsfestId));
  const done = new Set(medalled.map((m) => m.categoryId));
  return rows.map((e) => {
    const mine = cats.filter((c) => c.eventId === e.id);
    return {
      ...e,
      categories: mine.map(categoryLabel),
      finished: mine.filter((c) => done.has(c.id)).length,
    };
  });
}

export async function getEventAdmin(db: Db, sportsfestId: number, eventId: number) {
  const [event] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.sportsfestId, sportsfestId)))
    .limit(1);
  if (!event) return null;
  const cats = await db
    .select()
    .from(categories)
    .where(eq(categories.eventId, eventId))
    .orderBy(asc(categories.sort), asc(categories.name));
  return { ...event, categories: cats };
}

/**
 * A URL name for a new event: its name, with a number added if another event that year
 * has it. Set once, so renaming the event never breaks a shared link.
 */
export async function freeEventSlug(db: Db, sportsfestId: number, name: string) {
  const base = slugify(name) || 'event';
  const rows = await db
    .select({ slug: events.slug })
    .from(events)
    .where(and(eq(events.sportsfestId, sportsfestId), like(events.slug, `${base}%`)));
  const taken = new Set(rows.map((r) => r.slug));
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

type EventInput = Pick<
  typeof events.$inferInsert,
  'name' | 'type' | 'status' | 'venue' | 'startsAt' | 'note'
>;

export async function createEvent(
  db: Db,
  sportsfestId: number,
  input: EventInput,
  categoryNames: string[],
) {
  const slug = await freeEventSlug(db, sportsfestId, input.name);
  const [row] = await db
    .insert(events)
    .values({ ...input, slug, sportsfestId })
    .returning({ id: events.id });
  await runBatch(
    db,
    categoryNames.map((name, sort) =>
      db.insert(categories).values({ eventId: row.id, name, sort }),
    ),
  );
  return row.id;
}

export async function updateEvent(db: Db, id: number, input: EventInput) {
  await db.update(events).set(input).where(eq(events.id, id));
}

/** Deletes an event. Only offered while it has no results or matches. */
export async function deleteEvent(db: Db, id: number) {
  await db.delete(events).where(eq(events.id, id));
}

export async function eventHasResults(db: Db, eventId: number) {
  const [row] = await db
    .select({ n: count() })
    .from(categories)
    .leftJoin(placements, eq(placements.categoryId, categories.id))
    .leftJoin(stages, eq(stages.categoryId, categories.id))
    .where(
      and(
        eq(categories.eventId, eventId),
        sql`(${placements.id} is not null or ${stages.id} is not null)`,
      ),
    );
  return (row?.n ?? 0) > 0;
}

export async function addCategory(
  db: Db,
  eventId: number,
  c: { name: string; groupName: string | null; sort: number },
) {
  await db.insert(categories).values({ eventId, ...c });
}

export async function renameCategory(
  db: Db,
  eventId: number,
  id: number,
  c: { name: string; groupName: string | null; sort: number },
) {
  await db
    .update(categories)
    .set(c)
    .where(and(eq(categories.id, id), eq(categories.eventId, eventId)));
}

/** Removes a category with its results and matches. */
export async function deleteCategory(db: Db, eventId: number, id: number) {
  await db.delete(categories).where(and(eq(categories.id, id), eq(categories.eventId, eventId)));
}

/* Results */

export async function listFinishes(db: Db, categoryId: number) {
  return db.select().from(placements).where(eq(placements.categoryId, categoryId));
}

/** Replaces a category's finishing places. */
export async function saveFinishes(
  db: Db,
  categoryId: number,
  finishes: Array<Finish & { mark?: string | null }>,
) {
  await runBatch(db, [
    db.delete(placements).where(eq(placements.categoryId, categoryId)),
    ...finishes.map((f) =>
      db
        .insert(placements)
        .values({ categoryId, tribuId: f.tribuId, place: f.place, mark: f.mark ?? null }),
    ),
  ]);
}

/** Replaces a category's medals with custom counts (1 gold and 2 silvers, say). */
export async function saveMedalCounts(db: Db, categoryId: number, counts: MedalCount[]) {
  await runBatch(db, [
    db.delete(placements).where(eq(placements.categoryId, categoryId)),
    ...counts.map((c) =>
      db
        .insert(placements)
        .values({ categoryId, tribuId: c.tribuId, place: c.place, count: c.count }),
    ),
  ]);
}

/**
 * Switches a category between one place per tribu and custom medal counts, converting
 * what is already entered in the same batch so the tally never sees half of it.
 */
export async function setCustomMedals(
  db: Db,
  categoryId: number,
  on: boolean,
  rows: Array<{ tribuId: number; place: number; count: number }>,
) {
  await runBatch(db, [
    db.update(categories).set({ customMedals: on }).where(eq(categories.id, categoryId)),
    db.delete(placements).where(eq(placements.categoryId, categoryId)),
    ...rows.map((r) =>
      db
        .insert(placements)
        .values({ categoryId, tribuId: r.tribuId, place: r.place, count: r.count }),
    ),
  ]);
}

/* Brackets and groups */

export async function getCompetition(db: Db, categoryId: number) {
  const stageRows = await db
    .select()
    .from(stages)
    .where(eq(stages.categoryId, categoryId))
    .orderBy(asc(stages.sort));
  const ids = db.select({ id: stages.id }).from(stages).where(eq(stages.categoryId, categoryId));
  const [matchRows, entries] = stageRows.length
    ? await Promise.all([
        db
          .select()
          .from(matches)
          .where(inArray(matches.stageId, ids))
          .orderBy(asc(matches.round), asc(matches.position)),
        db.select().from(stageEntries).where(inArray(stageEntries.stageId, ids)),
      ])
    : [[], []];
  return { stages: stageRows, matches: matchRows, entries };
}

export type Competition = Awaited<ReturnType<typeof getCompetition>>;
type MatchRow = Competition['matches'][number];

/**
 * Keys for a category's knockout matches as the core bracket rules know them: the grand
 * final is "GF", a single-elimination third-place match "P3", the rest their database ID.
 */
function matchKeys(c: Competition) {
  const double = c.stages.some((s) => s.kind === 'upper');
  const kinds = new Map(c.stages.map((s) => [s.id, s.kind]));
  const keys = new Map<number, string>();
  for (const m of c.matches) {
    const kind = kinds.get(m.stageId);
    if (!kind || kind === 'group') continue;
    keys.set(m.id, kind === 'final' ? (double ? 'GF' : 'P3') : String(m.id));
  }
  return { keys, double, kinds };
}

/** The core bracket key of one knockout match, or null for round-robin matches. */
export const bracketKey = (c: Competition, matchId: number) =>
  matchKeys(c).keys.get(matchId) ?? null;

/** The knockout matches of a category as the core bracket sees them. */
export function toBracket(c: Competition): BracketMatch[] {
  const { keys, double, kinds } = matchKeys(c);
  return c.matches.flatMap((m): BracketMatch[] => {
    const key = keys.get(m.id);
    if (!key) return [];
    const kind = kinds.get(m.stageId);
    const link = (id: number | null, slot: 'home' | 'away' | null) => {
      const to = id === null ? undefined : keys.get(id);
      return to && slot ? { key: to, slot } : null;
    };
    return [
      {
        key,
        stage: kind === 'final' ? (double ? 'final' : 'single') : (kind as BracketStage),
        round: m.round,
        position: m.position,
        home: m.homeTribuId,
        away: m.awayTribuId,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
        winner: m.winnerTribuId,
        status: m.status === 'done' ? 'done' : m.status === 'bye' ? 'bye' : 'scheduled',
        winnerTo: link(m.winnerToMatchId, m.winnerToSlot),
        loserTo: link(m.loserToMatchId, m.loserToSlot),
      },
    ];
  });
}

/** Writes back the matches a core result changed, by comparing them with the stored rows. */
export async function applyBracket(db: Db, c: Competition, after: BracketMatch[]) {
  const { keys } = matchKeys(c);
  const rowByKey = new Map<string, MatchRow>();
  for (const m of c.matches) {
    const key = keys.get(m.id);
    if (key) rowByKey.set(key, m);
  }
  const queries: Query[] = [];
  for (const m of after) {
    const row = rowByKey.get(m.key);
    if (!row) continue;
    // Live, postponed and cancelled are kept unless the core rule decided the match.
    const status =
      m.status === 'done' || m.status === 'bye'
        ? m.status
        : row.status === 'done' || row.status === 'bye'
          ? 'scheduled'
          : row.status;
    const changed =
      row.homeTribuId !== m.home ||
      row.awayTribuId !== m.away ||
      row.homeScore !== m.homeScore ||
      row.awayScore !== m.awayScore ||
      row.winnerTribuId !== m.winner ||
      row.status !== status;
    if (!changed) continue;
    queries.push(
      db
        .update(matches)
        .set({
          homeTribuId: m.home,
          awayTribuId: m.away,
          homeScore: m.homeScore,
          awayScore: m.awayScore,
          winnerTribuId: m.winner,
          status,
        })
        .where(eq(matches.id, row.id)),
    );
  }
  await runBatch(db, queries);
}

const STAGE_NAMES: Record<BracketStage, string> = {
  single: 'Knockout',
  upper: 'Upper bracket',
  lower: 'Lower bracket',
  final: 'Grand final',
};

/**
 * The entire draw is one D1 transaction. Resolve generated IDs by stage order and
 * match position inside the batch, never by the order SQLite happens to return rows.
 * JSON row sets keep even large double round robins below the D1 bind limit.
 */
export async function createCompetition(
  db: Db,
  categoryId: number,
  entrants: number[],
  plan: { rounds: Array<Array<[number, number | null]>>; bracket: BracketMatch[] },
  rule: { win: number; draw: number; loss: number },
  groupName: string,
) {
  const { rounds, bracket } = plan;
  const groupOf = (m: BracketMatch) => (m.key === 'P3' ? 'third' : m.stage);
  const used = (['single', 'upper', 'lower', 'final', 'third'] as const).filter((g) =>
    bracket.some((m) => groupOf(m) === g),
  );
  const stageRows = [
    ...(rounds.length ? [{ kind: 'group', name: groupName, ...rule }] : []),
    ...used.map((kind) =>
      kind === 'third'
        ? { kind: 'final', name: 'Third place' }
        : { kind, name: rounds.length && kind === 'single' ? 'Playoffs' : STAGE_NAMES[kind] },
    ),
  ];
  const draw = bracket.map((m) => ({
    ...m,
    stage: used.indexOf(groupOf(m)) + (rounds.length ? 1 : 0),
    round: m.key === 'P3' ? 1 : m.round,
    position: m.key === 'P3' ? 1 : m.position,
  }));
  const games = [
    ...rounds.flatMap((pairs, round) =>
      pairs
        .filter(([, away]) => away !== null)
        .map(([home, away], i) => ({
          stage: 0,
          round: round + 1,
          position: i + 1,
          home,
          away,
        })),
    ),
    ...draw,
  ];
  const client = db.$client;
  // The scalar subquery is evaluated once. A concurrent second setup hits the
  // category_id NOT NULL constraint before it can append anything to the first.
  const queries = [
    client
      .prepare(`
      INSERT INTO stages (category_id, kind, name, sort, points_win, points_draw, points_loss)
      SELECT (SELECT ? WHERE NOT EXISTS (SELECT 1 FROM stages WHERE category_id = ?)),
             value->>'$.kind', value->>'$.name', key, coalesce(value->>'$.win', 3),
             coalesce(value->>'$.draw', 1), coalesce(value->>'$.loss', 0)
      FROM json_each(?)
    `)
      .bind(categoryId, categoryId, JSON.stringify(stageRows)),
  ];
  if (rounds.length) {
    queries.push(
      client
        .prepare(`
      INSERT INTO stage_entries (stage_id, tribu_id, seed)
      SELECT s.id, j.value, j.key + 1 FROM json_each(?) j
      JOIN stages s ON s.category_id = ? AND s.kind = 'group'
    `)
        .bind(JSON.stringify(entrants), categoryId),
    );
  }
  queries.push(
    client
      .prepare(`
    INSERT INTO matches (stage_id, round, position, home_tribu_id, away_tribu_id, winner_tribu_id, status)
    SELECT s.id, j.value->>'$.round', j.value->>'$.position', j.value->>'$.home', j.value->>'$.away',
           j.value->>'$.winner', coalesce(j.value->>'$.status', 'scheduled')
    FROM json_each(?) j JOIN stages s ON s.category_id = ? AND s.sort = j.value->>'$.stage'
  `)
      .bind(JSON.stringify(games), categoryId),
  );
  if (draw.length) {
    queries.push(
      client
        .prepare(`
      WITH draw AS MATERIALIZED (
        SELECT m.id, j.value AS game, j.value->>'$.key' AS code
        FROM json_each(?) j JOIN stages s ON s.category_id = ? AND s.sort = j.value->>'$.stage'
        JOIN matches m ON m.stage_id = s.id AND m.round = j.value->>'$.round'
                       AND m.position = j.value->>'$.position'
      )
      UPDATE matches SET winner_to_match_id = w.id, winner_to_slot = d.game->>'$.winnerTo.slot',
                         loser_to_match_id = l.id, loser_to_slot = d.game->>'$.loserTo.slot'
      FROM draw d LEFT JOIN draw w ON w.code = d.game->>'$.winnerTo.key'
                  LEFT JOIN draw l ON l.code = d.game->>'$.loserTo.key'
      WHERE matches.id = d.id AND (w.id IS NOT NULL OR l.id IS NOT NULL)
    `)
        .bind(JSON.stringify(draw), categoryId),
    );
  }
  try {
    await client.batch(queries);
    return true;
  } catch (error) {
    // D1 rolled the batch back. A draw still present belongs to another setup.
    const [existing] = await db
      .select({ id: stages.id })
      .from(stages)
      .where(eq(stages.categoryId, categoryId))
      .limit(1);
    if (existing) return false;
    throw error;
  }
}

export async function updateStageRule(
  db: Db,
  stageId: number,
  rule: { win: number; draw: number; loss: number },
) {
  await db
    .update(stages)
    .set({ pointsWin: rule.win, pointsDraw: rule.draw, pointsLoss: rule.loss })
    .where(eq(stages.id, stageId));
}

/** Time, place and status of a match; tribus too, for matches no result has decided. */
export async function updateMatchDetails(
  db: Db,
  id: number,
  d: {
    startsAt: Date | null;
    venue: string | null;
    status?: (typeof matches.$inferSelect)['status'];
  },
) {
  await db.update(matches).set(d).where(eq(matches.id, id));
}

/** A round-robin result: a draw is allowed, so there may be no winner. */
export async function recordGroupResult(
  db: Db,
  id: number,
  home: number | null,
  away: number | null,
) {
  const done = home !== null && away !== null;
  const [m] = await db.select().from(matches).where(eq(matches.id, id)).limit(1);
  if (!m) return;
  await db
    .update(matches)
    .set({
      homeScore: home,
      awayScore: away,
      status: done ? 'done' : 'scheduled',
      winnerTribuId: !done || home === away ? null : home > away ? m.homeTribuId : m.awayTribuId,
    })
    .where(eq(matches.id, id));
}

/** The first knockout round: where the draw is made and where tribus can be swapped. */
export function firstRound(c: Competition) {
  const upper = c.stages.find((s) => s.kind === 'upper');
  const opening = upper ?? c.stages.find((s) => s.kind === 'single');
  if (!opening) return [];
  return c.matches.filter((m) => m.stageId === opening.id && m.round === 1);
}

/** Whether any playoff or knockout match has a result, after which the draw is fixed. */
export const knockoutStarted = (c: Competition) => {
  const knockout = new Set(c.stages.filter((s) => s.kind !== 'group').map((s) => s.id));
  return c.matches.some((m) => knockout.has(m.stageId) && m.status === 'done');
};

/** Puts tribus into the first knockout round by position, as the draw says. */
export async function setFirstRound(
  db: Db,
  c: Competition,
  draw: Array<{ position: number; home: number | null; away: number | null }>,
) {
  const round = firstRound(c);
  await runBatch(
    db,
    draw.flatMap((d) => {
      const m = round.find((x) => x.position === d.position);
      return m
        ? [
            db
              .update(matches)
              .set({ homeTribuId: d.home, awayTribuId: d.away })
              .where(eq(matches.id, m.id)),
          ]
        : [];
    }),
  );
}

/** Trades the tribus in two slots of the first knockout round, in one batch. */
export async function swapSlots(
  db: Db,
  a: { id: number; slot: 'home' | 'away'; tribuId: number | null },
  b: { id: number; slot: 'home' | 'away'; tribuId: number | null },
) {
  const col = (slot: 'home' | 'away') => (slot === 'home' ? 'homeTribuId' : 'awayTribuId');
  if (a.id === b.id) {
    await db
      .update(matches)
      .set({ [col(a.slot)]: b.tribuId, [col(b.slot)]: a.tribuId })
      .where(eq(matches.id, a.id));
    return;
  }
  // Empty both first, so the "a tribu can't play itself" check never sees a half swap.
  await runBatch(db, [
    db
      .update(matches)
      .set({ [col(a.slot)]: null })
      .where(eq(matches.id, a.id)),
    db
      .update(matches)
      .set({ [col(b.slot)]: null })
      .where(eq(matches.id, b.id)),
    db
      .update(matches)
      .set({ [col(a.slot)]: b.tribuId })
      .where(eq(matches.id, a.id)),
    db
      .update(matches)
      .set({ [col(b.slot)]: a.tribuId })
      .where(eq(matches.id, b.id)),
  ]);
}

/** Removes one elims match. Callers check it belongs to an elims stage of the category. */
export async function deleteMatch(db: Db, id: number) {
  await db.delete(matches).where(eq(matches.id, id));
}

/** Removes every match of one elims round. */
export async function deleteRound(db: Db, stageId: number, round: number) {
  await db.delete(matches).where(and(eq(matches.stageId, stageId), eq(matches.round, round)));
}

/** Adds a match to an elims round, after the matches already in it. */
export async function addGroupMatch(
  db: Db,
  stageId: number,
  round: number,
  homeTribuId: number,
  awayTribuId: number,
) {
  const [last] = await db
    .select({ n: sql<number>`coalesce(max(${matches.position}), 0)` })
    .from(matches)
    .where(and(eq(matches.stageId, stageId), eq(matches.round, round)));
  await db.insert(matches).values({
    stageId,
    round,
    position: (last?.n ?? 0) + 1,
    homeTribuId,
    awayTribuId,
  });
}

export async function deleteCompetition(db: Db, categoryId: number) {
  await db.delete(stages).where(eq(stages.categoryId, categoryId));
}
