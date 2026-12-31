import { and, or, type SQL, sql } from 'drizzle-orm';
import { stories } from '../schema';

/**
 * Stories readers can see: published ones, and scheduled ones whose time has come. The
 * same rule as `isLive` in src/core/stories.ts, written for the database.
 *
 * The unary `+` in front of each column is deliberate. It tells SQLite not to answer the
 * OR from the `stories_feed` index, which it otherwise does, then sorting every live story
 * to find the newest few. Without it, the date, kind and section indexes keep their order
 * and a page reads only the rows it shows.
 */
const status = sql`+${stories.status}`;
const publishedAt = sql`+${stories.publishedAt}`;

export const liveStory = or(
  sql`${status} = 'published'`,
  and(sql`${status} = 'scheduled'`, sql`${publishedAt} <= (unixepoch())`),
) as SQL;
