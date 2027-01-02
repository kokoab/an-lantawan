import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { editors } from './site';

// Provider tokens are sealed before writing. The encryption key lives only in Worker secrets.
export const newsroomConnections = sqliteTable('newsroom_connections', {
  provider: text('provider', { enum: ['facebook', 'drive'] }).primaryKey(),
  grant: text('grant').notNull(),
  connectedBy: integer('connected_by')
    .notNull()
    .references(() => editors.id),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});
