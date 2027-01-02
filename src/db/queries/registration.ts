import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { z } from 'zod';
import type { Review, registrationProfile } from '../../core/auth/registration';
import type { Db } from '../client';
import { accessRequests, editors, newsroomRoles } from '../schema';

/** The unique email keeps repeat attempts from changing the original request or decision. */
export async function requestAccess(db: Db, profile: z.infer<typeof registrationProfile>) {
  const client = db.$client;
  const [, result] = await client.batch([
    client
      .prepare(`INSERT INTO access_requests(email,name)
      SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM editors WHERE email=?)
      ON CONFLICT(email) DO NOTHING`)
      .bind(profile.email, profile.name, profile.email),
    client
      .prepare(`SELECT id FROM access_requests WHERE email=? AND status='pending'
      AND NOT EXISTS (SELECT 1 FROM editors WHERE email=?)`)
      .bind(profile.email, profile.email),
  ]);
  return result.results.length ? 'pending' : 'closed';
}

export function pendingRequests(db: Db, after = 0) {
  return db
    .select({
      id: accessRequests.id,
      email: accessRequests.email,
      name: accessRequests.name,
      createdAt: accessRequests.createdAt,
    })
    .from(accessRequests)
    .leftJoin(editors, eq(editors.email, accessRequests.email))
    .where(
      and(eq(accessRequests.status, 'pending'), isNull(editors.id), gt(accessRequests.id, after)),
    )
    .orderBy(accessRequests.id)
    .limit(21);
}

export function accessRoles(db: Db) {
  return db
    .select({ value: newsroomRoles.id, label: newsroomRoles.name })
    .from(newsroomRoles)
    .where(ne(newsroomRoles.id, 1))
    .orderBy(newsroomRoles.id)
    .limit(100);
}

/** D1 batches are atomic. Each step depends on the previous change, so stale forms
 * cannot grant access or record a second decision. Never upsert an editor. */
export async function reviewRequest(db: Db, reviewer: number, review: Review) {
  const client = db.$client;
  const status = review.intent === 'approve' ? 'approved' : 'rejected';
  const role = review.intent === 'approve' ? review.roleId : null;
  const decide = client
    .prepare(`UPDATE access_requests SET status=?, reviewed_by=?, reviewed_at=unixepoch()
    WHERE id=? AND status='pending'
      AND EXISTS (SELECT 1 FROM editors WHERE id=? AND role_id=1 AND archived_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM editors WHERE email=access_requests.email)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM newsroom_roles WHERE id=? AND id<>1))`)
    .bind(status, reviewer, review.id, reviewer, role, role);
  const statements = [decide];
  if (review.intent === 'approve') {
    statements.push(
      client
        .prepare(`INSERT INTO editors(name,email,role_id,position,department)
      SELECT ?,email,?,?,? FROM access_requests WHERE id=? AND changes()=1`)
        .bind(review.name, review.roleId, review.position, review.department, review.id),
    );
  }
  statements.push(
    client
      .prepare(`INSERT INTO activity_log(editor_id,area,action,entity_type,entity_id,summary)
    SELECT ?,'Staff',?,'access_request',?,? WHERE changes()=1`)
      .bind(reviewer, status, review.id, `Staff access request ${status}.`),
  );
  const [result] = await client.batch(statements);
  return result.meta.changes === 1;
}
