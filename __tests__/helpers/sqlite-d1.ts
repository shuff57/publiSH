import { createRequire } from 'node:module';

// node:sqlite (Node >= 22.5), loaded via require with a local type because
// the installed @types/node predates it.
type SqliteStmt = {
  all(...args: unknown[]): Record<string, unknown>[];
  run(...args: unknown[]): { changes: number | bigint };
  /** The result columns (none for a write without RETURNING); newer Node only. */
  columns?: () => unknown[];
};
export type DatabaseSync = { exec(sql: string): void; prepare(sql: string): SqliteStmt; close(): void };
const { DatabaseSync: Ctor } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSync;
};

export function openMemoryDb(): DatabaseSync {
  return new Ctor(':memory:');
}

type Stmt = { sql: string; args: unknown[] };
function exec(sqlite: DatabaseSync, s: Stmt) {
  const st = sqlite.prepare(s.sql);
  // A read returns rows: asked of SQLite where it can say (so WITH ... SELECT is a read and WITH ... UPDATE a write).
  const reads = typeof st.columns === 'function' ? st.columns().length > 0 : /^\s*(SELECT|PRAGMA)|RETURNING/i.test(s.sql);
  if (reads) {
    const rows = st.all(...s.args);
    return { results: rows, meta: { changes: rows.length } };
  }
  const r = st.run(...s.args);
  return { results: [], meta: { changes: Number(r.changes) } };
}

/** Minimal D1-shaped adapter over node:sqlite so production SQL runs as-is. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function d1(sqlite: DatabaseSync): any {
  return {
    prepare(sql: string) {
      const stmt = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) {
          stmt.args = args;
          return stmt;
        },
        async first() {
          return exec(sqlite, stmt).results[0] ?? null;
        },
        async all() {
          return exec(sqlite, stmt);
        },
        async run() {
          return exec(sqlite, stmt);
        },
      };
      return stmt;
    },
    async batch(stmts: Stmt[]) {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => exec(sqlite, s));
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
