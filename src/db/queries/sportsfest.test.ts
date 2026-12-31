import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_ROWS,
  applyCorrection,
  archiveCorrection,
  archiveKey,
} from '../../core/sportsfest/archive';
import { type FormatPlan, planMatches } from '../../core/sportsfest/format';
import { testDb } from '../test-db';
import { createCompetition, getCompetition, listEventsAdmin, toBracket } from './admin/sportsfest';
import { getCurrentSportsfest } from './navigation';
import { getEvent, getSportsfest, getTally, listSportsfests } from './sportsfest';
import { archiveRows, saveArchiveRecord } from './sportsfest-archive';

function fixture(n = 15) {
  const ctx = testDb();
  const entrants = Array.from({ length: n }, (_, i) => 100 + i);
  for (const id of entrants)
    ctx.sqlite
      .prepare("insert into tribus(id, name, slug, color) values (?, ?, ?, '#333333')")
      .run(id, `T ${id}`, `t-${id}`);
  ctx.sqlite.exec(`
    insert into sportsfests (id, year, name) values (100, 2028, 'Next');
    insert into events (id, sportsfest_id, name, slug, type) values (101, 100, 'Basketball', 'basketball', 'bracket');
    insert into categories (id, event_id, name) values (102, 101, 'Open');
  `);
  function setup(elims: FormatPlan['elims'], playoffs: FormatPlan['playoffs']) {
    const plan = planMatches({ elims, playoffs, advance: 8, thirdPlace: true }, entrants);
    if (!plan.ok) throw Error(plan.error);
    return createCompetition(
      ctx.db,
      102,
      entrants,
      plan.value,
      { win: 2, draw: 1, loss: 0 },
      'Elims',
    );
  }
  return { ...ctx, setup };
}

describe('Sportsfest storage', () => {
  it('loads 105 matches and their ordered sets without binding every match or category', async () => {
    const { db, sqlite, setup, batches } = fixture();
    await setup(1, 'none');
    expect(batches).toHaveLength(1);
    sqlite.exec(`
      insert into match_sets select id, 2, 5, 6 from matches;
      insert into match_sets select id, 1, 7, 8 from matches;
      with recursive nums(n) as (select 1 union all select n+1 from nums where n < 110)
      insert into categories(event_id, name) select 101, 'More ' || n from nums;
    `);
    const page = await getEvent(db, 100, 'basketball', 102);
    const group = page?.stages[0];
    expect(group?.matches).toHaveLength(105);
    expect(group?.tribuIds).toHaveLength(15);
    expect(
      group?.matches.every(
        (m) => m.sets.length === 2 && m.sets[0].n === 1 && m.sets.every((s) => s.matchId === m.id),
      ),
    ).toBe(true);
    expect((await listEventsAdmin(db, 100))[0].categories).toHaveLength(111);
    sqlite.close();
  });
  it('creates two legs, playoff links and seeds in one batch, refusing a duplicate setup', async () => {
    const { db, sqlite, setup, batches } = fixture();
    await setup(2, 'double');
    expect(batches).toHaveLength(1);
    const comp = await getCompetition(db, 102);
    expect(comp.stages.map((s) => s.kind)).toEqual(['group', 'upper', 'lower', 'final']);
    expect(comp.stages[0].pointsWin).toBe(2);
    expect(comp.matches).toHaveLength(210 + 14);
    const draw = toBracket(comp);
    expect(draw.filter((m) => m.winnerTo?.key === 'GF')).toHaveLength(2);
    expect(draw.filter((m) => m.loserTo)).toHaveLength(7);
    expect(await setup(1, 'none')).toBe(false);
    expect(await getCompetition(db, 102)).toEqual(comp);
    sqlite.close();
  });
  it('rolls back a failure linking playoffs and allows a clean retry', async () => {
    const { db, sqlite, setup } = fixture();
    sqlite.exec(
      "create trigger fail_link before update of winner_to_match_id on matches begin select raise(abort, 'failed link'); end;",
    );
    await expect(setup(1, 'knockout')).rejects.toThrow('failed link');
    expect(await getCompetition(db, 102)).toEqual({ stages: [], matches: [], entries: [] });
    sqlite.exec('drop trigger fail_link');
    await setup(0, 'knockout');
    const draw = toBracket(await getCompetition(db, 102));
    expect(draw.filter((m) => m.loserTo?.key === 'P3')).toHaveLength(2);
    expect(draw.filter((m) => m.status === 'bye')).toHaveLength(1);
    sqlite.close();
  });
});

describe('Sportsfest archive boundaries', () => {
  it('keeps existing results untouched and never treats a later year as archived', async () => {
    const { db, sqlite } = testDb();
    sqlite.exec(`
      insert into sportsfests (id, year, name, status) values (100, 2026, 'Demo', 'ongoing');
      insert into events(id, sportsfest_id, name, slug, type) values (101,100,'Chess','chess','mind');
      insert into categories (id,event_id,name) values (102,101,'Demo');
      insert into placements (category_id,tribu_id,place,count) values (102,1,1,99);
    `);
    const sf = await getSportsfest(db, 2026);
    if (!sf) throw Error('Archive missing');
    expect((await getTally(db, sf))[0].gold).toBe(45);
    expect((await getCurrentSportsfest(db))?.status).toBe('final');
    expect((await listSportsfests(db)).map((r) => r.year)).toEqual([2026]);
    expect((await getEvent(db, 100, 'chess'))?.results[0].count).toBe(99);
    sqlite.exec(
      "insert into sportsfests (id, year, name, status) values (103,2027,'Live','ongoing')",
    );
    expect((await getCurrentSportsfest(db))?.status).toBe('ongoing');
    expect((await getSportsfest(db))?.archived).toBe(false);
    expect(await getSportsfest(db, 2024)).toBeNull();
    sqlite.close();
  });
  it('keeps earlier years and their original tribu colours and placements', async () => {
    const { db, sqlite } = testDb();
    sqlite.exec(`
      insert into sportsfests (id, year, name, status) values (101, 2025, 'Earlier year', 'final');
      insert into events(id, sportsfest_id, name, slug, type) values (102,101,'Chess','chess','mind');
      insert into categories (id,event_id,name) values (103,102,'Open');
      insert into sportsfest_tribus (sportsfest_id, tribu_id) values (101,2);
      insert into placements (category_id,tribu_id,place,count) values (103,2,1,7);
    `);
    const old = await getSportsfest(db, 2025);
    if (!old) throw Error('Earlier year missing');
    expect(old.archived).toBe(false);
    expect((await getTally(db, old))[0].gold).toBe(7);
    expect(old.tribus[0].color).toBe('#FFD400');
    expect((await getSportsfest(db, 2026))?.tribus[0].color).toBe('#1F57D6');
    expect((await listSportsfests(db)).map((r) => r.year)).toEqual([2026, 2025]);
    expect((await getCurrentSportsfest(db))?.year).toBe(2026);
    sqlite.close();
  });
  it('applies only edited fields, flags new evidence and rejects stale saves and resets', async () => {
    const { db, sqlite } = testDb();
    sqlite.exec("insert into editors (id, name, email) values (300, 'Test', 'test@example.com')");
    const [first, second] = ARCHIVE_ROWS;
    const edit = {
      ...first,
      report: 'Correction',
      sources: [{ label: 'Record', url: 'https://example.org/' }],
    };
    const delta = archiveCorrection(first, edit);
    expect(Object.keys(delta.changes).sort()).toEqual(['report', 'sources']);
    expect(applyCorrection({ ...first, inference: 'New' }, delta)).toMatchObject({
      inference: 'New',
      stale: false,
    });
    expect(applyCorrection({ ...first, report: 'Updated evidence' }, delta)).toMatchObject({
      report: 'Correction',
      stale: true,
    });
    expect(await saveArchiveRecord(db, first, edit, '', 300)).toBe(true);
    expect(await saveArchiveRecord(db, first, edit, '', 300)).toBe(false);
    const [saved] = await archiveRows(db);
    expect(saved).toMatchObject({ report: 'Correction', edited: true, sources: edit.sources });
    expect(await saveArchiveRecord(db, first, null, saved.revision, 300)).toBe(true);
    expect(await saveArchiveRecord(db, first, edit, saved.revision, 300)).toBe(false);
    expect(await saveArchiveRecord(db, first, null, saved.revision, 300)).toBe(false);
    sqlite.prepare('insert into settings (key,value) values (?,?)').run(
      archiveKey(second.id),
      JSON.stringify({
        ...delta,
        changes: { sources: [{ label: 'Unsafe', url: 'javascript:alert(1)' }] },
      }),
    );
    const rows = await archiveRows(db);
    expect(rows[0]).toMatchObject({ ...first, edited: false });
    expect(rows[1]).toMatchObject(second);
    sqlite.close();
  });
});
