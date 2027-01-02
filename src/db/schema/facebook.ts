import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { newsroomTickets } from './newsroom';
import { editors } from './site';

// One public send per ticket. A missing URL after dispatch is ambiguous:
// never expire the claim or send again automatically.
export const facebookPublications = sqliteTable('facebook_publications', {
  ticketId: integer('ticket_id')
    .primaryKey()
    .references(() => newsroomTickets.id),
  editorId: integer('editor_id')
    .notNull()
    .references(() => editors.id),
  requestHash: text('request_hash').notNull(),
  startedAt: text('started_at').notNull(),
  url: text('url'),
});
