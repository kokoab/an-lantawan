import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registrationProfile, reviewForm } from '../../core/auth/registration';
import { canOpenAdmin } from '../../core/newsroom-rules';
import { testDb } from '../test-db';
import { pendingRequests, requestAccess, reviewRequest } from './registration';

let fixture: ReturnType<typeof testDb>;
const profile = { name: 'Test writer', email: 'writer@example.test' };
const approve = {
  intent: 'approve',
  id: '1',
  name: 'Writer',
  roleId: '4',
  position: 'Writer',
  department: 'News',
};
beforeEach(() => {
  fixture = testDb();
  fixture.sqlite.exec(
    "INSERT INTO editors(id,name,email,role_id) VALUES(401,'Test writer','admin@example.test',1),(402,'Staff','staff@example.test',4)",
  );
});
afterEach(() => fixture.sqlite.close());

describe('staff registration', () => {
  it('restricts privileged routes and validates Google profiles and review input', () => {
    for (const path of ['/admin/requests', '/admin/connections']) {
      expect(canOpenAdmin(path, 'POST', ['roles'], 4)).toBe(false);
      expect(canOpenAdmin(path, 'GET', ['roles'], 1)).toBe(true);
    }
    expect(registrationProfile.safeParse({ ...profile, name: null }).success).toBe(false);
    expect(reviewForm.safeParse({ ...approve, roleId: '1' }).success).toBe(false);
    expect(reviewForm.safeParse({ ...approve, email: 'other@example.test' }).success).toBe(false);
  });
  it('keeps matching names pending and records one decision despite retries', async () => {
    const { db, sqlite } = fixture;
    expect(await requestAccess(db, profile)).toBe('pending');
    expect(await requestAccess(db, { ...profile, name: 'Changed' })).toBe('pending');
    expect(await pendingRequests(db)).toMatchObject([profile]);
    const editor = () => sqlite.prepare('select * from editors where email=?').get(profile.email);
    expect(editor()).toBeUndefined();
    const decision = reviewForm.parse(approve);
    expect(await reviewRequest(db, 402, decision)).toBe(false);
    expect(await reviewRequest(db, 401, reviewForm.parse({ ...approve, roleId: '99999' }))).toBe(
      false,
    );
    expect(editor()).toBeUndefined();
    expect(await reviewRequest(db, 401, decision)).toBe(true);
    expect(await reviewRequest(db, 401, decision)).toBe(false);
    expect(editor()).toMatchObject({
      role_id: 4,
      name: 'Writer',
      position: 'Writer',
      department: 'News',
    });
    expect(await pendingRequests(db)).toEqual([]);
    expect(
      sqlite.prepare("select id from activity_log where entity_type='access_request'").all(),
    ).toHaveLength(1);
  });
  it('keeps the queue bounded and rolls back access if audit logging fails', async () => {
    const { db, sqlite } = fixture;
    sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10000)
      INSERT INTO access_requests(email,name) SELECT 'writer'||i||'@example.test','Test Writer' FROM n`);
    const first = await pendingRequests(db);
    expect(first).toHaveLength(21);
    expect((await pendingRequests(db, first[19].id))[0].id).toBe(first[20].id);
    sqlite.exec(`CREATE TRIGGER fail_log BEFORE INSERT ON activity_log
      BEGIN SELECT RAISE(ABORT,'test rollback'); END`);
    await expect(reviewRequest(db, 401, reviewForm.parse(approve))).rejects.toThrow(
      'test rollback',
    );
    expect((await pendingRequests(db))[0].id).toBe(1);
    expect(
      sqlite.prepare("select id from editors where email='writer1@example.test'").get(),
    ).toBeUndefined();
  });
  it('does not reopen a rejection or reactivate an account removed during review', async () => {
    const { db, sqlite } = fixture;
    await requestAccess(db, profile);
    expect(await reviewRequest(db, 401, { intent: 'reject', id: 1 })).toBe(true);
    expect(await requestAccess(db, profile)).toBe('closed');
    expect(await reviewRequest(db, 401, reviewForm.parse(approve))).toBe(false);
    const second = { ...profile, email: 'second@example.test' };
    await requestAccess(db, second);
    const [row] = await pendingRequests(db);
    sqlite
      .prepare('insert into editors(name,email,archived_at) values(?,?,1)')
      .run(second.name, second.email);
    expect(await reviewRequest(db, 401, reviewForm.parse({ ...approve, id: String(row.id) }))).toBe(
      false,
    );
    expect(await requestAccess(db, second)).toBe('closed');
    expect(
      sqlite.prepare('select archived_at from editors where email=?').get(second.email),
    ).toMatchObject({ archived_at: 1 });
  });
});
