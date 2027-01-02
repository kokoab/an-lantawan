import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../db/test-db';
import { runDelivery } from './delivery';
import { endpoint, settings } from './push';

const now = new Date('2027-01-01T00:00:00.000Z');
let fixture: ReturnType<typeof testDb>;
const sender = vi.fn(async () => 201);
beforeEach(() => {
  fixture = testDb();
  sender.mockReset().mockResolvedValue(201);
  fixture.sqlite.exec(`
    INSERT INTO editors(id,name,email,preferences) VALUES(401,'Test','test@example.test','{"push":true}');
    INSERT INTO newsroom_projects(id,name,prefix,year,logo,default_time,member_ids,reviewer_ids,columns)
      VALUES(1,'Test','AL','2026','torch','18:00','[]','[]','[]');
    INSERT INTO newsroom_tickets(id,project_id,number,key,title,type,requirements,stage,post_at,location,assignees,reviewer_ids,updated_at)
      VALUES(1,1,1,'AL-1','Private','Photo','','todo','2027-01-02T00:00:00.000Z','','[{"personId":401},{"personId":401}]','[]','2026-12-01T00:00:00.000Z');
    INSERT INTO newsroom_subscriptions(person_id,endpoint,auth,p256dh,updated_at) VALUES(401,'https://web.push.apple.com/test','a','b','2026-12-02T00:00:00.000Z');
  `);
});
afterEach(() => fixture.sqlite.close());
const send = (at = now) => fixture.invocation(() => runDelivery(fixture.db.$client, sender, at));
function notices() {
  return fixture.sqlite.prepare('SELECT kind,text FROM newsroom_notifications ORDER BY id').all();
}
describe('Web Push boundaries', () => {
  it.each([
    'https://localhost/test',
    'http://web.push.apple.com/test',
    'https://fcm.googleapis.com.evil.com/fcm/send/n',
    'https://fcm.googleapis.com/other',
    'https://evil@web.push.apple.com/t',
    'https://web.push.apple.com:8443/test',
    'https://web.push.apple.com/%2f',
    'https://web.push.apple.com/../test',
  ])('rejects %s', (url) => expect(endpoint.safeParse(url).success).toBe(false));
  it.each([
    'https://web.push.apple.com/a_b',
    'https://fcm.googleapis.com/fcm/send/Ab:c-D',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA_ABC-',
  ])('allows %s', (url) => expect(endpoint.safeParse(url).success).toBe(true));
  it('does not offer an unconfigured service', () => expect(settings({})).toBeNull());
});
describe('scheduled newsroom notifications', () => {
  it('uses a rolling 24 hour window, once per person and posting instant', async () => {
    await send(new Date(now.getTime() - 60000));
    expect(notices()).toHaveLength(0);
    await send();
    await send();
    expect(notices()).toHaveLength(1);
    expect(sender).toHaveBeenCalledTimes(1);
    fixture.sqlite.exec("UPDATE newsroom_tickets SET post_at='2027-01-02T01:00:00.000Z'");
    await send();
    expect(notices()).toHaveLength(1);
    await send(new Date('2027-01-01T01:00:00Z'));
    expect(notices()).toHaveLength(2);
  });
  it.each([
    "stage='published'",
    'backlog=1',
    'post_at=NULL',
    "assignees='[]'",
    "post_at='2027-01-01T00:00:00.000Z'",
  ])('drops cancelled and ineligible reminders for %s', async (change) => {
    fixture.sqlite.exec(`UPDATE newsroom_tickets SET ${change}`);
    await send();
    expect(notices()).toHaveLength(0);
  });
  it('leaves an inbox reminder when push is disconnected, respecting the chosen lead time', async () => {
    fixture.sqlite.exec(`UPDATE editors SET preferences='{"reminderHours":2}'`);
    await send();
    expect(notices()).toHaveLength(0);
    await runDelivery(fixture.db.$client, null, new Date('2027-01-01T22:00:00Z'));
    expect(notices()).toHaveLength(1);
    expect(sender).not.toHaveBeenCalled();
  });
  it('combines an imminent assignment and reminder and removes expired devices', async () => {
    fixture.sqlite.exec(
      `INSERT INTO newsroom_notifications(person_id,ticket_id,kind,text,at) VALUES(401,1,'assignment','Assigned','2027-01-01T00:00:00.000Z')`,
    );
    sender.mockResolvedValue(410);
    await send();
    await send();
    expect(notices()).toHaveLength(1);
    expect(notices()[0].text).toContain('Manila');
    expect(sender).toHaveBeenCalledTimes(1);
    expect(fixture.sqlite.prepare('SELECT * FROM newsroom_subscriptions').all()).toHaveLength(0);
  });
  it('retries a failed delivery and rechecks cancellation before retry', async () => {
    sender.mockResolvedValue(503);
    await send();
    await send();
    expect(sender).toHaveBeenCalledTimes(1);
    await send(new Date('2027-01-01T00:06:00Z'));
    expect(sender).toHaveBeenCalledTimes(2);
    fixture.sqlite.exec('UPDATE newsroom_projects SET archived=1');
    await send(new Date('2027-01-01T00:12:00Z'));
    expect(sender).toHaveBeenCalledTimes(2);
  });
  it('honors per-category and global opt-out without deleting the inbox', async () => {
    fixture.sqlite.exec(`UPDATE editors SET preferences='{"push":true,"mentions":false,"reminders":false}';
  INSERT INTO newsroom_notifications(person_id,ticket_id,kind,text,at) SELECT 401,1,value,'details','2027-01-01T00:00:00.000Z' FROM json_each('["mention","review","returned","assignment"]')`);
    await send();
    expect(sender).toHaveBeenCalledTimes(3);
    expect(notices()).toHaveLength(4);
    fixture.sqlite.exec(
      `UPDATE editors SET preferences='{"push":false}'; INSERT INTO newsroom_notifications(person_id,ticket_id,kind,text,at) VALUES(401,1,'assignment','details','2027-01-01T00:00:00.000Z')`,
    );
    await send();
    expect(sender).toHaveBeenCalledTimes(3);
  });
});
it('retries only the device that failed, including across repeated cron invocations', async () => {
  fixture.sqlite.exec(
    `INSERT INTO newsroom_subscriptions(person_id,endpoint,auth,p256dh,updated_at) VALUES(401,'https://web.push.apple.com/other','a','b','2026-12-02T00:00:00.000Z')`,
  );
  sender.mockResolvedValueOnce(201).mockResolvedValueOnce(503);
  await send();
  await send(new Date('2027-01-01T00:06:00Z'));
  await send(new Date('2027-01-01T00:12:00Z'));
  expect(sender).toHaveBeenCalledTimes(3);
});
it('opens the assignments list for grouped work without including any ticket copy', async () => {
  fixture.sqlite.exec(`UPDATE newsroom_tickets SET post_at=NULL;
 INSERT INTO newsroom_notifications(person_id,ticket_id,kind,text,at) VALUES(401,1,'assignment','You were assigned 3 tickets in Test.','2027-01-01T00:00:00.000Z')`);
  await send();
  expect(sender).toHaveBeenCalledWith(expect.anything(), {
    kind: 'assignment',
    id: 1,
    ticketId: null,
  });
});
it('bounds delivery work for a busy desk and claims each notification once', async () => {
  fixture.sqlite.exec(`UPDATE newsroom_tickets SET post_at=NULL;
 WITH RECURSIVE rows(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM rows WHERE i<50)
 INSERT INTO newsroom_notifications(person_id,ticket_id,kind,text,at) SELECT 401,1,'mention','Details','2027-01-01T00:00:00.000Z' FROM rows`);
  await send();
  expect(sender).toHaveBeenCalledTimes(12);
  expect(fixture.batches).toHaveLength(2);
  await Promise.all([
    runDelivery(fixture.db.$client, sender, now),
    runDelivery(fixture.db.$client, sender, now),
  ]);
  await send();
  await send();
  expect(sender).toHaveBeenCalledTimes(50);
  expect(
    fixture.sqlite.prepare('SELECT id FROM newsroom_notifications WHERE pushed_at IS NULL').all(),
  ).toHaveLength(0);
});

describe('Manila event reminders', () => {
  it('uses only the start of a range, at 9 AM on the previous day even with a legacy posting time', async () => {
    fixture.sqlite.exec(
      "UPDATE newsroom_tickets SET event_date='2027-01-02',event_end='2027-01-05'",
    );
    await send(new Date('2027-01-01T00:59:59Z'));
    expect(notices()).toHaveLength(0);
    await send(new Date('2027-01-01T01:00:00Z'));
    await send(new Date('2027-01-01T01:01:00Z'));
    await send(new Date('2027-01-04T01:00:00Z'));
    expect(notices()).toHaveLength(1);
    expect(notices()[0].text).toContain('02/01/2027');
    expect(sender).toHaveBeenCalledTimes(1);
  });
  it('respects project time across a year boundary and drops a retry after rescheduling', async () => {
    fixture.sqlite.exec(
      "UPDATE newsroom_tickets SET post_at=NULL,event_date='2027-01-01'; UPDATE newsroom_projects SET reminder_time='00:15'",
    );
    sender.mockResolvedValue(503);
    await send(new Date('2026-12-30T16:14:00Z'));
    expect(notices()).toHaveLength(0);
    await send(new Date('2026-12-30T16:15:00Z'));
    fixture.sqlite.exec("UPDATE newsroom_tickets SET event_date='2027-01-02'");
    await send(new Date('2026-12-30T16:21:00Z'));
    expect(sender).toHaveBeenCalledTimes(1);
    await send(new Date('2026-12-31T16:15:00Z'));
    expect(sender).toHaveBeenCalledTimes(2);
  });
});
