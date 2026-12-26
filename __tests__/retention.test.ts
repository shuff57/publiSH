import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));

import { purgeExpiredData, RATE_LIMIT_PURGE_SECONDS, RATE_LIMIT_PURGE_HOURS } from '@/lib/retention';
import { RATE_POLICIES } from '@/lib/rate-limit';

const count = (t: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t}`).all()[0] as { n: number }).n;

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO products (id, slug, name, price, stock_qty) VALUES (900, 'p900', 'Tee', 10, 5);
    INSERT INTO contact_messages (name, email, message, created_at) VALUES
      ('Old', 'o@x.com', 'hi', datetime('now', '-400 days')), ('New', 'n@x.com', 'hi', datetime('now'));
    INSERT INTO email_log (kind, to_email, success, created_at) VALUES
      ('welcome', 'o@x.com', 1, datetime('now', '-100 days')), ('welcome', 'n@x.com', 1, datetime('now'));
    INSERT INTO stock_notifications (product_id, email, confirm_sent_at) VALUES
      (900, 'old@x.com', datetime('now', '-8 days')), (900, 'new@x.com', datetime('now'));
    INSERT INTO stock_notifications (product_id, email, confirmed_at, confirm_sent_at) VALUES
      (900, 'ok@x.com', datetime('now'), datetime('now', '-30 days'));
    INSERT INTO rate_limits (key, window_start, count) VALUES
      ('contact:1.1.1.1', CAST(strftime('%s', 'now') AS INTEGER) - 26 * 3600, 3),
      ('contact:2.2.2.2', CAST(strftime('%s', 'now') AS INTEGER) - 3000, 1);
  `);
});

describe('purgeExpiredData', () => {
  it('deletes only rows past their window', async () => {
    const r = await purgeExpiredData(d1(sqlite));
    expect(r.contactMessages).toBe(1);
    expect(r.emailLog).toBe(1);
    expect(r.stockNotifications).toBe(1);
    expect(r.rateLimits).toBe(1);
    expect(count('rate_limits')).toBe(1);
    expect(count('contact_messages')).toBe(1);
    expect(count('email_log')).toBe(1);
    expect(count('stock_notifications')).toBe(2);
  });
});

describe('order address scrubbing', () => {
  const addr = (id: number) => (sqlite.prepare('SELECT shipping_address a FROM orders WHERE id = ?').all(id)[0] as { a: string | null }).a;
  it('clears held addresses of deleted accounts and details of 7-year-old orders only', async () => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email) VALUES (1, 'Deleted customer', 'deleted-1@deleted.invalid'), (2, 'Live', 'live@x.com');
      INSERT INTO orders (id, customer_id, status, shipping_address, notes, view_token, total_amount, created_at, updated_at) VALUES
        (1, 1, 'delivered', 'old deleted', NULL, NULL, 1, datetime('now', '-60 days'), datetime('now', '-40 days')),
        (2, 1, 'delivered', 'recent deleted', NULL, NULL, 1, datetime('now', '-5 days'), datetime('now', '-2 days')),
        (3, 2, 'delivered', 'live recent', NULL, NULL, 1, datetime('now', '-60 days'), datetime('now', '-40 days')),
        (4, 2, 'delivered', 'live ancient', 'n', 't', 1, datetime('now', '-8 years'), datetime('now', '-8 years'));
    `);
    const r = await purgeExpiredData(d1(sqlite));
    expect(r.deletedAccountAddresses).toBe(1);
    expect(r.oldOrderDetails).toBe(1);
    expect([addr(1), addr(2), addr(3), addr(4)]).toEqual([null, 'recent deleted', 'live recent', null]);
    expect(count('orders')).toBe(4);
  });
});

describe('scheduling', () => {
  it('wires a daily cron to the purge', () => {
    const toml = readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');
    expect(toml).toMatch(/main = "custom-worker\.js"/);
    // The top-level Worker's triggers: the daily jobs, plus the hourly email-campaign run (lib/crons.ts).
    const triggers = /\n\[triggers\]\n(?:#.*\n)*crons = (\[[^\]]*\])/.exec(toml);
    expect(triggers).not.toBeNull();
    expect(JSON.parse(triggers![1])).toContain('17 3 * * *');
    expect(readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8')).toMatch(/purgeExpiredData/);
  });
});

describe('rate-limit counters', () => {
  const windows = Object.values(RATE_POLICIES).map((p) => p.windowSec);

  it('are kept an hour past the longest window any policy uses, so no limit is cut short', () => {
    expect(RATE_LIMIT_PURGE_SECONDS).toBe(Math.max(...windows) + 3600);
    for (const [name, p] of Object.entries(RATE_POLICIES)) expect(RATE_LIMIT_PURGE_SECONDS, name).toBeGreaterThan(p.windowSec);
    // Today the longest windows are a day (sandboxAi, sandboxAiAll, collabPost, collabReport): 25 hours.
    expect(Math.max(...windows)).toBe(24 * 60 * 60);
    expect(RATE_LIMIT_PURGE_HOURS).toBe(25);
  });

  it('a day-long counter halfway through its day survives the daily cleanup and still refuses', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    const db = d1(sqlite);
    const start = Date.now() - 20 * 60 * 60 * 1000; // 20 hours ago
    for (let i = 0; i < RATE_POLICIES.collabPost.limit; i++) expect((await checkRateLimit(db, 'collabPost', 'maker-1', start)).allowed).toBe(true);
    await purgeExpiredData(db);
    expect((await checkRateLimit(db, 'collabPost', 'maker-1')).allowed).toBe(false);
    // Once the whole day and the hour after it are over, the cleanup takes it.
    sqlite.exec(`UPDATE rate_limits SET window_start = window_start - 6 * 3600 WHERE key = 'collabPost:maker-1'`);
    await purgeExpiredData(db);
    expect(count('rate_limits')).toBe(1); // only the fresh contact counter from the fixture is left
  });
});
