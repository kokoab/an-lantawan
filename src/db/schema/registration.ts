import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createdAt, id, oneOf } from './columns';
import { editors } from './site';

const statuses = ['pending', 'approved', 'rejected'] as const;

/** A decision is final for this email. Only an editor record grants access. */
export const accessRequests = sqliteTable(
  'access_requests',
  {
    id: id(),
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    status: text('status', { enum: statuses }).notNull().default('pending'),
    createdAt: createdAt(),
    reviewedAt: integer('reviewed_at', { mode: 'timestamp' }),
    reviewedBy: integer('reviewed_by').references(() => editors.id),
  },
  (t) => [
    oneOf('access_requests_status', t.status, statuses),
    index('access_requests_queue').on(t.status, t.id),
  ],
);
