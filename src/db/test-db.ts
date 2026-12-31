import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

/** https://developers.cloudflare.com/d1/platform/limits/ (Workers Free, which the site stays on). */
export const D1_QUERY_LIMIT = 1000;
export const D1_PARAMETER_LIMIT = 100;

export const migrationsDir = fileURLToPath(new URL('../../migrations/', import.meta.url));
export const migrationFiles = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();

/** Apply migration files as wrangler does: each file atomic, and a failure names the file. */
export function applyMigrations(sqlite: DatabaseSync, names: string[] = migrationFiles) {
  for (const name of names) {
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(readFileSync(migrationsDir + name, 'utf8'));
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw new Error(`${name} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}

/**
 * Run the real migrations and Drizzle queries in memory. Mirror D1: atomic batches, 100 bound
 * parameters per statement (batched ones too) and, inside `invocation()`, the per-invocation
 * query limit, where one `db.batch()` counts as one query however many statements it holds.
 */
export function testDb() {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const batches: string[][] = [];
  /** Queries made in the current `invocation()`; null outside one, where nothing is counted. */
  let used: number | null = null;

  function spendQuery() {
    if (used !== null && ++used > D1_QUERY_LIMIT) {
      throw new Error('Too many API requests by single Worker invocation');
    }
  }

  /** Run one request's worth of work as a Worker invocation would, and fail past the limit. */
  async function invocation<T>(work: () => Promise<T>): Promise<T> {
    used = 0;
    try {
      return await work();
    } finally {
      used = null;
    }
  }

  function prepare(sql: string) {
    const stmt = sqlite.prepare(sql);
    return {
      bind(...params: SQLInputValue[]) {
        if (params.length > D1_PARAMETER_LIMIT) throw new Error('Too many D1 parameters');
        /** Runs the statement without counting it: a batch counts once, as a whole. */
        function execute() {
          const results = stmt.all(...params);
          const meta = sqlite
            .prepare('SELECT changes() AS changes, last_insert_rowid() AS last_row_id')
            .get();
          return { success: true, results, meta };
        }
        function all() {
          spendQuery();
          return execute();
        }
        return {
          sql,
          execute,
          all,
          run: all,
          raw() {
            spendQuery();
            stmt.setReturnArrays(true);
            return stmt.all(...params);
          },
        };
      },
    };
  }

  const client = {
    prepare,
    batch(queries: Array<ReturnType<ReturnType<typeof prepare>['bind']>>) {
      spendQuery();
      batches.push(queries.map((q) => q.sql));
      sqlite.exec('BEGIN');
      try {
        const results = queries.map((q) => q.execute());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const db = drizzle(client as unknown as D1Database, { schema });
  return { db, sqlite, batches, invocation };
}
