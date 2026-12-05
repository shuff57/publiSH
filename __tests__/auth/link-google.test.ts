import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

// node:sqlite (Node >= 22.5) is loaded via require with a local type because
// the installed @types/node predates it.
type SqliteStmt = {
  all(...args: unknown[]): Record<string, unknown>[];
  get(...args: unknown[]): unknown;
};
type DatabaseSync = { exec(sql: string): void; prepare(sql: string): SqliteStmt };
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSync;
};
import { googleLinkConflict, linkGoogleToCustomer } from '@/lib/auth/link-google';

// Minimal D1-shaped adapter over node:sqlite so the real SQL runs.
type Bound = { sql: string; args: unknown[] };
function d1(sqlite: DatabaseSync) {
  const exec = (s: Bound) => sqlite.prepare(s.sql).all(...s.args);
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
          return exec(stmt)[0] ?? null;
        },
        async all() {
          return { results: exec(stmt) };
        },
        async run() {
          exec(stmt);
          return { success: true };
        },
      };
      return stmt;
    },
    async batch(stmts: Bound[]) {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => ({ results: exec(s) }));
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

const OLD_PWD_AT = '2020-01-01 00:00:00';
const VERIFIED_AT = '2021-01-01 00:00:00';

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY, name TEXT, email TEXT UNIQUE,
      password_hash TEXT, salt TEXT, google_sub TEXT,
      email_verified_at TEXT, password_changed_at TEXT
    );
    CREATE UNIQUE INDEX idx_customers_google_sub ON customers(google_sub) WHERE google_sub IS NOT NULL;
    CREATE TABLE password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE NOT NULL,
      email TEXT NOT NULL, expires_at TEXT NOT NULL, consumed_at TEXT
    );
    INSERT INTO customers VALUES
      (1, 'Attacker', 'victim@x.com', 'h1', 's1', NULL, NULL, '${OLD_PWD_AT}'),
      (2, 'Real', 'real@x.com', 'h2', 's2', NULL, '${VERIFIED_AT}', '${OLD_PWD_AT}'),
      (3, 'Other', 'taken@x.com', 'h3', 's3', 'other-sub', NULL, '${OLD_PWD_AT}');
    INSERT INTO password_reset_tokens (token, email, expires_at, consumed_at) VALUES
      ('t1', 'Victim@X.com', '2099-01-01', NULL),
      ('t2', 'real@x.com', '2099-01-01', NULL),
      ('t3', 'taken@x.com', '2099-01-01', NULL),
      ('t4', 'bystander@x.com', '2099-01-01', NULL);
  `);
  db = d1(sqlite);
});

const customer = (id: number) =>
  sqlite.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown>;
const token = (t: string) =>
  sqlite.prepare('SELECT consumed_at FROM password_reset_tokens WHERE token = ?').get(t) as {
    consumed_at: string | null;
  };

describe('linkGoogleToCustomer (real SQL on node:sqlite)', () => {
  it('unverified row: clears password, bumps password_changed_at, verifies, revokes tokens', async () => {
    const res = await linkGoogleToCustomer(db, 1, 'g-victim');
    const row = customer(1);
    expect(row.google_sub).toBe('g-victim');
    expect(row.password_hash).toBeNull();
    expect(row.salt).toBeNull();
    expect(row.password_changed_at).not.toBe(OLD_PWD_AT);
    expect(String(row.password_changed_at) > OLD_PWD_AT).toBe(true);
    expect(row.email_verified_at).not.toBeNull();
    expect(res).toEqual({ pwdAt: row.password_changed_at });
    // Case-insensitive token revocation; other addresses untouched.
    expect(token('t1').consumed_at).not.toBeNull();
    expect(token('t4').consumed_at).toBeNull();
  });

  it('verified row: only google_sub changes (password kept), tokens revoked', async () => {
    const res = await linkGoogleToCustomer(db, 2, 'g-real');
    const row = customer(2);
    expect(row).toMatchObject({
      google_sub: 'g-real',
      password_hash: 'h2',
      salt: 's2',
      email_verified_at: VERIFIED_AT,
      password_changed_at: OLD_PWD_AT,
    });
    expect(res).toEqual({ pwdAt: OLD_PWD_AT });
    expect(token('t2').consumed_at).not.toBeNull();
  });

  it('row with a different google_sub: nothing changes and null is returned', async () => {
    const res = await linkGoogleToCustomer(db, 3, 'g-intruder');
    expect(res).toBeNull();
    expect(customer(3)).toMatchObject({
      google_sub: 'other-sub',
      password_hash: 'h3',
      salt: 's3',
      email_verified_at: null,
      password_changed_at: OLD_PWD_AT,
    });
    expect(token('t3').consumed_at).toBeNull();
  });

  it('re-linking the same google_sub is allowed and idempotent', async () => {
    await linkGoogleToCustomer(db, 2, 'g-real');
    const res = await linkGoogleToCustomer(db, 2, 'g-real');
    expect(res).toEqual({ pwdAt: OLD_PWD_AT });
    expect(customer(2).password_hash).toBe('h2');
  });
});

describe('googleLinkConflict (real SQL on node:sqlite)', () => {
  it('true when the email row holds a different google_sub (case-insensitive)', async () => {
    expect(await googleLinkConflict(db, ' Taken@X.com ', 'g-intruder')).toBe(true);
  });

  it('false when the email row has no google_sub or the same one', async () => {
    expect(await googleLinkConflict(db, 'victim@x.com', 'g-new')).toBe(false);
    expect(await googleLinkConflict(db, 'taken@x.com', 'other-sub')).toBe(false);
  });

  it('false when no row has the email', async () => {
    expect(await googleLinkConflict(db, 'nobody@x.com', 'g-new')).toBe(false);
  });

  it('false when the sub already owns some row (jwt matches by sub first)', async () => {
    sqlite.exec("UPDATE customers SET google_sub = 'g-owner' WHERE id = 2");
    expect(await googleLinkConflict(db, 'taken@x.com', 'g-owner')).toBe(false);
  });
});
