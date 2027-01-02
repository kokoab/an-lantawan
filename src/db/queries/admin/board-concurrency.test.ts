import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { testDb } from '../../test-db';
import type { SignedInEditor } from '../auth';
import { changeTicket } from './newsroom-tickets';

const editor: SignedInEditor = {
  id: 401,
  name: 'Editor',
  email: 'editor@example.test',
  roleId: 1,
  permissions: ['workflow'],
  avatarUrl: null,
  person: null,
};
let fixture: ReturnType<typeof testDb>;
beforeEach(() => {
  fixture = testDb();
  fixture.sqlite.exec(`
    INSERT INTO editors(id,name,email,role_id) VALUES (401,'Editor','editor@example.test',1);
    INSERT INTO newsroom_projects(id,name,prefix,year,logo,default_time,member_ids,reviewer_ids,columns)
      VALUES (401,'News','NW','2027','torch','18:00','[]','[]','[]');
    INSERT INTO newsroom_tickets(id,project_id,number,key,title,type,requirements,stage,location,assignees,reviewer_ids,updated_at)
      SELECT value,401,value,'NW-' || value,'Story','News','','todo','','[]','[]','2027-01-01'
      FROM json_each('[1,2,3,4]');
  `);
});
afterEach(() => fixture.sqlite.close());

const move = (id: number, beforeId: number | null) =>
  changeTicket(fixture.db, editor, {
    action: 'moveTicket',
    id,
    stage: 'todo',
    beforeId,
    revision: 1,
  });

it('rejects a second reorder of different cards from the same tied snapshot', async () => {
  const results = await Promise.allSettled([move(4, 2), move(1, 3)]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  const { sqlite } = fixture;
  const events = sqlite.prepare('SELECT ticket_id FROM newsroom_activity').all();
  expect(events).toHaveLength(1);
  const order = sqlite.prepare('SELECT id FROM newsroom_tickets ORDER BY board_rank, id').all();
  expect(order.map((row) => row.id)).toEqual(
    events[0].ticket_id === 4 ? [1, 4, 2, 3] : [2, 1, 3, 4],
  );
});

it('rolls back when the target leaves the column before the write lock', async () => {
  const { sqlite } = fixture;
  const execute = sqlite.exec.bind(sqlite);
  vi.spyOn(sqlite, 'exec').mockImplementationOnce((statement) => {
    expect(statement).toBe('BEGIN');
    execute("UPDATE newsroom_tickets SET stage='review', revision=revision+1 WHERE id=2");
    execute(statement);
  });
  await expect(move(4, 2)).rejects.toThrow(/revision/);
  expect(sqlite.prepare('SELECT id FROM newsroom_activity').all()).toHaveLength(0);
  expect(
    sqlite.prepare('SELECT revision, board_rank FROM newsroom_tickets WHERE id=4').get(),
  ).toMatchObject({ revision: 1, board_rank: null });
  expect(sqlite.prepare('SELECT stage FROM newsroom_tickets WHERE id=2').get()?.stage).toBe(
    'review',
  );
});

it('allows another editor to reorder from the refreshed ranks in a large lane', async () => {
  const { sqlite } = fixture;
  sqlite.exec(`
    INSERT INTO newsroom_tickets(id,project_id,number,key,title,type,requirements,stage,location,assignees,reviewer_ids,updated_at)
      WITH RECURSIVE more(n) AS (VALUES(5) UNION ALL SELECT n+1 FROM more WHERE n<256)
      SELECT n,401,n,'NW-' || n,'Story','News','','todo','','[]','[]','2027-01-01' FROM more;
  `);
  await move(4, 2);
  await move(3, 4);
  const order = sqlite
    .prepare('SELECT id FROM newsroom_tickets ORDER BY board_rank, id LIMIT 4')
    .all();
  expect(order.map((row) => row.id)).toEqual([1, 3, 4, 2]);
});
