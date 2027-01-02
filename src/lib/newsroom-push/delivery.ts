import type { Device, Sender } from './push';

// A date-only assignment gets one reminder on the previous Manila calendar day.
// Keep existing posting schedules for legacy tickets, but never send both for one ticket.
const key = `'reminder:'||t.id||':'||coalesce(t.event_date,t.post_at)`;
const eligible = (at: string) => `(
 (t.event_date=date(${at},'+8 hours','+1 day') AND strftime('%H:%M',${at},'+8 hours')>=p.reminder_time)
 OR (t.event_date IS NULL AND unixepoch(t.post_at)>unixepoch(${at})
   AND unixepoch(t.post_at)<=unixepoch(${at})+3600*coalesce(json_extract(e.preferences,'$.reminderHours'),24))
)`;
const due = `WITH due AS (
 SELECT DISTINCT e.id AS person,t.id AS ticket,t.key,t.post_at,
   ${key} AS dedupe,
   CASE WHEN t.event_date IS NOT NULL THEN 'Event on '||strftime('%d/%m/%Y',t.event_date)||' (Manila).'
   ELSE 'Posting at '||strftime('%H:%M on %d/%m/%Y',t.post_at,'+8 hours')||' (Manila).' END AS message
 FROM newsroom_tickets t
 JOIN newsroom_projects p ON p.id=t.project_id AND p.archived=0
 JOIN json_each(t.assignees) a
 JOIN editors e ON e.id=json_extract(a.value,'$.personId') AND e.archived_at IS NULL
 WHERE t.stage IN ('todo','review','ready') AND t.backlog=0
 AND (t.event_date=date(?1,'+8 hours','+1 day') OR (t.event_date IS NULL AND t.post_at>?1 AND t.post_at<=?2))
 AND ${eligible('?1')}
 AND coalesce(json_extract(e.preferences,'$.reminders'),1)
 AND NOT EXISTS (SELECT 1 FROM newsroom_notifications n WHERE n.person_id=e.id AND n.dedupe_key=${key})
 LIMIT 200)`;
// Combine the first reminder with an assignment already waiting for delivery.
const combine =
  due +
  `
 UPDATE newsroom_notifications AS n SET dedupe_key=d.dedupe,text=n.text||char(10)||d.message
 FROM due d WHERE n.id=(SELECT max(id) FROM newsroom_notifications
 WHERE person_id=d.person AND ticket_id=d.ticket AND kind='assignment'
 AND pushed_at IS NULL AND read=0 AND dedupe_key IS NULL AND at>=?3)`;
const reminders =
  due +
  `
 INSERT OR IGNORE INTO newsroom_notifications(person_id,ticket_id,kind,text,at,dedupe_key)
 SELECT person,ticket,'reminder',key||' · '||message,?1,dedupe FROM due`;

// Lease atomically before I/O. A failed or interrupted run becomes eligible after five minutes.
// A trailing JSON array limits a retry to the devices that still need it.
const claim = `UPDATE newsroom_notifications
 SET pushed_at=?1||coalesce(substr(pushed_at,instr(pushed_at,'[')),'[]') WHERE id IN (
 SELECT id FROM newsroom_notifications WHERE pushed_at IS NULL
 OR (pushed_at>='retry:' AND pushed_at<?2) ORDER BY id LIMIT 12)`;
const recipients = `SELECT n.id,CASE WHEN n.kind='assignment' AND n.text GLOB 'You were assigned [0-9]* tickets in *'
 THEN NULL ELSE n.ticket_id END AS ticketId,n.kind,s.id AS deviceId,s.endpoint,s.auth,s.p256dh
 FROM newsroom_notifications n
 JOIN editors e ON e.id=n.person_id AND e.archived_at IS NULL
 JOIN newsroom_subscriptions s ON s.person_id=e.id AND s.updated_at<=n.at
 JOIN newsroom_tickets t ON t.id=n.ticket_id AND t.stage!='published' AND t.backlog=0
 JOIN newsroom_projects p ON p.id=t.project_id AND p.archived=0
 WHERE n.pushed_at BETWEEN ?1 AND ?1||'~'
 AND (n.pushed_at=?1||'[]' OR s.id IN (SELECT value FROM json_each(substr(n.pushed_at,length(?1)+1))))
 AND n.read=0 AND n.at>=?2 AND json_extract(e.preferences,'$.push')=1
 AND CASE n.kind
 WHEN 'mention' THEN coalesce(json_extract(e.preferences,'$.mentions'),1)
 WHEN 'review' THEN coalesce(json_extract(e.preferences,'$.reviews'),1)
 WHEN 'returned' THEN coalesce(json_extract(e.preferences,'$.assignments'),1)
 WHEN 'assignment' THEN coalesce(json_extract(e.preferences,'$.assignments'),1)
 WHEN 'reminder' THEN coalesce(json_extract(e.preferences,'$.reminders'),1)
   AND n.dedupe_key=${key}
   AND ${eligible('?3')}
   AND EXISTS (SELECT 1 FROM json_each(t.assignees) a WHERE json_extract(a.value,'$.personId')=e.id)
 ELSE 0 END
 LIMIT 36`;
interface Recipient extends Device {
  id: number;
  ticketId: number | null;
  kind: string;
  deviceId: number;
}
export async function runDelivery(db: D1Database, send: Sender | null, now = new Date()) {
  const at = now.toISOString();
  const offset = (minutes: number) => new Date(now.getTime() + minutes * 60000).toISOString();
  const lease = `retry:${offset(5)}:${crypto.randomUUID()}:`;
  const batch = [
    db.prepare(combine).bind(at, offset(7 * 1440), offset(-5)),
    db.prepare(reminders).bind(at, offset(7 * 1440)),
  ];
  if (send)
    batch.push(
      db.prepare(claim).bind(lease, `retry:${at};`),
      db.prepare(recipients).bind(lease, offset(-1440), at),
    );
  const result = await db.batch<Recipient>(batch);
  if (!send) return;
  const expired: number[] = [];
  const retry: Record<number, number[]> = {};
  const rows = result[3].results;
  // Workers allow six concurrent outbound connections.
  for (let i = 0; i < rows.length; i += 6) {
    await Promise.all(
      rows.slice(i, i + 6).map(async (row) => {
        const status = await send(row, {
          id: row.id,
          ticketId: row.ticketId,
          kind: row.kind,
        }).catch(() => 503);
        if (status === 404 || status === 410) expired.push(row.deviceId);
        else if (status < 200 || status >= 300) {
          retry[row.id] ??= [];
          retry[row.id].push(row.deviceId);
        }
      }),
    );
  }
  if (!result[2].meta.changes) return;
  const finish = db
    .prepare(
      `UPDATE newsroom_notifications SET pushed_at=coalesce(
          ?2||json_extract(?3,'$."'||id||'"'), ?1
        ) WHERE pushed_at BETWEEN ?2 AND ?2||'~'`,
    )
    .bind(at, lease, JSON.stringify(retry));
  const actions = [finish];
  if (expired.length)
    actions.push(
      db
        .prepare('DELETE FROM newsroom_subscriptions WHERE id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(expired)),
    );
  await db.batch(actions);
}
