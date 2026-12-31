import { eq, inArray, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { people } from './schema';
import { D1_PARAMETER_LIMIT, D1_QUERY_LIMIT, testDb } from './test-db';

describe('testDb mirrors D1', () => {
  const person = (i: number) => ({ name: `Person ${i}`, slug: `person-${i}` });

  it('rejects more than 100 bound parameters in a statement, batched or not', async () => {
    const { db } = testDb();
    const ids = Array.from({ length: D1_PARAMETER_LIMIT + 1 }, (_, i) => i);
    const lookup = () => db.select().from(people).where(inArray(people.id, ids));
    // Drizzle wraps a failed query and keeps D1's error as the cause.
    await expect(lookup()).rejects.toHaveProperty('cause.message', 'Too many D1 parameters');
    await expect(db.batch([lookup()])).rejects.toThrow('Too many D1 parameters');
  });

  it('rolls back a batch when one statement fails', async () => {
    const { db } = testDb();
    const add = () => db.insert(people).values(person(1));
    await expect(db.batch([add(), add()])).rejects.toThrow(/UNIQUE/);
    expect(await db.select().from(people).where(eq(people.slug, 'person-1'))).toEqual([]);
  });

  it('counts a batch as one query, however many statements it holds', async () => {
    const { db, invocation } = testDb();
    const inserts = Array.from({ length: 2 * D1_QUERY_LIMIT }, (_, i) =>
      db.insert(people).values(person(i)),
    );
    const before = await db.$count(people);
    await invocation(() => db.batch(inserts as unknown as Parameters<typeof db.batch>[0]));
    expect(await db.$count(people)).toBe(before + inserts.length);
  });

  // Drizzle reads through `raw()` and runs statements through `all()`, so cover both.
  type Db = ReturnType<typeof testDb>['db'];
  it.each([
    ['select', (db: Db) => db.select({ one: sql`1` }).from(people).limit(1)],
    ['run', (db: Db) => db.run(sql`select 1`)],
  ])('fails an invocation with more separate queries than the limit (%s)', async (_, query) => {
    const { db, invocation } = testDb();
    const queries = (count: number) => async () => {
      for (let i = 0; i < count; i++) await query(db);
    };
    await invocation(queries(D1_QUERY_LIMIT));
    await query(db); // outside an invocation nothing is counted
    await expect(invocation(queries(D1_QUERY_LIMIT + 1))).rejects.toHaveProperty(
      'cause.message',
      'Too many API requests by single Worker invocation',
    );
    await invocation(queries(1)); // the count starts again with each invocation
  });
});
