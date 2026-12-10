import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let failPrivacyInsert = false;
// Wraps the in-memory D1 so one insert can be made to fail (a D1 fault).
function db() {
  const real = d1(sqlite);
  return {
    ...real,
    prepare(sql: string) {
      if (failPrivacyInsert && /INSERT INTO privacy_requests/.test(sql)) {
        return { bind: () => ({ all: async () => { throw new Error('D1 down'); } }) };
      }
      return real.prepare(sql);
    },
    batch: real.batch,
  };
}
vi.mock('@/lib/db', () => ({ getD1: () => db() }));

const sentMail: { to: string; text: string; kind: string }[] = [];
vi.mock('@/lib/email/transport', () => ({
  sendEmail: vi.fn(async (a: { to: string; text: string; kind: string }) => {
    sentMail.push(a);
    return { success: true, error: null };
  }),
}));

import { deleteDataByEmail } from '@/lib/account-deletion';
import { startPrivacyRequest, confirmPrivacyRequest, hashToken } from '@/lib/privacy-confirmation';
import { purgeExpiredData } from '@/lib/retention';
import { sendPrivacyRequestConfirm } from '@/lib/email/send';
import { POST as requestPOST } from '@/app/api/privacy/request/route';
import { GET as confirmGET } from '@/app/api/privacy/confirm/route';
import { GET as healthGET } from '@/app/api/health/privacy-requests/route';

const rows = (sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  failPrivacyInsert = false;
  sentMail.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('deleteDataByEmail with duplicate customer rows', () => {
  it('refuses when a later duplicate has a sign-in and deletes nothing', async () => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email, phone) VALUES (1, 'Guest', 'dup@x.com', '555');
      INSERT INTO customers (id, name, email, password_hash, salt) VALUES (2, 'Acct', 'DUP@x.com', 'h', 's');
    `);
    expect(await deleteDataByEmail(db(), 'dup@x.com')).toEqual({ ok: false, reason: 'has_account' });
    expect(rows('SELECT name FROM customers ORDER BY id').map((r) => r.name)).toEqual(['Guest', 'Acct']);
  });

  it('refuses when a later duplicate has a Google sign-in', async () => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email) VALUES (1, 'Guest', 'dup@x.com');
      INSERT INTO customers (id, name, email, google_sub) VALUES (2, 'G', 'Dup@x.com', 'sub');
    `);
    expect(await deleteDataByEmail(db(), 'dup@x.com')).toEqual({ ok: false, reason: 'has_account' });
    expect(rows('SELECT name FROM customers WHERE id = 1')).toEqual([{ name: 'Guest' }]);
  });

  it('deletes every guest row, including case variants', async () => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email, phone) VALUES (1, 'One', 'dup@x.com', '1'), (2, 'Two', 'DUP@x.com', '2');
    `);
    expect(await deleteDataByEmail(db(), 'Dup@X.com')).toEqual({ ok: true, kind: 'customer' });
    expect(rows('SELECT name, email, phone FROM customers ORDER BY id')).toEqual([
      { name: 'Deleted customer', email: 'deleted-1@deleted.invalid', phone: null },
      { name: 'Deleted customer', email: 'deleted-2@deleted.invalid', phone: null },
    ]);
  });

  it('an open order on the second row blocks the whole deletion before anything is changed', async () => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email) VALUES (1, 'One', 'dup@x.com'), (2, 'Two', 'DUP@x.com');
      INSERT INTO orders (id, customer_id, status, total_amount) VALUES (5, 2, 'processing', 10);
    `);
    expect(await deleteDataByEmail(db(), 'dup@x.com')).toEqual({ ok: false, reason: 'open_orders' });
    expect(rows('SELECT name FROM customers ORDER BY id').map((r) => r.name)).toEqual(['One', 'Two']);
  });
});

describe('confirmPrivacyRequest', () => {
  const pending = async (createdAt = '2026-09-01 10:00:00') => {
    const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
    sqlite
      .prepare(
        `INSERT INTO privacy_request_confirmations (email, request_type, details, token_hash, created_at) VALUES (?,?,?,?,?)`
      )
      .run('a@x.com', 'delete', 'hi', await hashToken(token), createdAt);
    return token;
  };

  it('dates the request from the day the form was submitted, not the click', async () => {
    const created = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const token = await pending(created);
    const res = await confirmPrivacyRequest(db(), token);
    expect(res.ok).toBe(true);
    expect(rows('SELECT received_at, source FROM privacy_requests')).toEqual([{ received_at: created.slice(0, 10), source: 'web' }]);
  });

  it('keeps the link usable when logging the request fails, then works on retry', async () => {
    // created_at within the 24h window relative to the sqlite clock
    const created = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const token = await pending(created);
    failPrivacyInsert = true;
    await expect(confirmPrivacyRequest(db(), token)).rejects.toThrow('D1 down');
    expect(rows('SELECT created_at FROM privacy_request_confirmations')).toEqual([{ created_at: created }]);
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(0);
    failPrivacyInsert = false;
    const again = await confirmPrivacyRequest(db(), token);
    expect(again.ok).toBe(true);
    expect(rows('SELECT email FROM privacy_requests')).toEqual([{ email: 'a@x.com' }]);
    expect((await confirmPrivacyRequest(db(), token)).ok).toBe(false);
  });
});

describe('throttled resubmission', () => {
  const post = () =>
    requestPOST(
      new Request('http://localhost/api/privacy/request', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@x.com', type: 'export' }),
        headers: { origin: 'http://localhost:3000', 'cf-connecting-ip': '198.51.100.7' },
      })
    );

  it('the API tells a real send from a throttled one and the form shows a distinct message', async () => {
    const first = (await (await post()).json()) as { data: { status: string } };
    expect(first.data.status).toBe('sent');
    const second = await post();
    expect(second.status).toBe(201);
    expect(((await second.json()) as { data: { status: string } }).data.status).toBe('throttled');
    expect(sentMail).toHaveLength(1);
    const form = readFileSync('app/privacy/request/PrivacyRequestForm.tsx', 'utf8');
    expect(form).toMatch(/data\?\.status === 'throttled'/);
    expect(form).toMatch(/did not send another/);
  });

  it('startPrivacyRequest reports throttled without sending', async () => {
    const send = vi.fn(async () => true);
    await startPrivacyRequest(db(), { email: 'b@x.com', type: 'delete' }, send);
    const r = await startPrivacyRequest(db(), { email: 'b@x.com', type: 'delete' }, send);
    expect(r).toEqual({ ok: true, status: 'throttled' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('emailed link', () => {
  it('points at a route that exists and serves the confirm button for that token', async () => {
    const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
    await sendPrivacyRequestConfirm({ email: 'a@x.com', type: 'export', token });
    const url = new URL(sentMail[0].text.match(/https?:\/\/\S+/)![0]);
    expect(url.pathname).toBe('/api/privacy/confirm');
    expect(existsSync(`app${url.pathname}/route.ts`)).toBe(true);
    const res = await confirmGET(new Request(url.toString()));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`value="${token}"`);
    expect(body).toContain('action="/api/privacy/confirm"');
    expect(existsSync('app/api/privacy/confirm/route.ts')).toBe(true);
  });

  it('the confirm page is not rate limited (only the POST counts)', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await confirmGET(new Request('http://localhost/api/privacy/confirm?token=abc', { headers: { 'cf-connecting-ip': '198.51.100.8' } }));
      expect(res.status).toBe(200);
    }
  });
});

describe('retention of a never-confirmed address', () => {
  it('its privacy_confirm email_log row is purged with the 90-day email log window, and the page says 90 days', async () => {
    sqlite.exec(`
      INSERT INTO email_log (kind, to_email, success, created_at) VALUES
        ('privacy_confirm', 'bystander@x.com', 1, datetime('now', '-91 days')),
        ('privacy_confirm', 'recent@x.com', 1, datetime('now', '-1 days'));
    `);
    await purgeExpiredData(db());
    expect(rows('SELECT to_email FROM email_log')).toEqual([{ to_email: 'recent@x.com' }]);
    expect(readFileSync('components/policies/PrivacyBody.tsx', 'utf8')).toMatch(/email log entries older than 90 days/);
  });
});

describe('GET /api/health/privacy-requests', () => {
  it('is 200 when migrations 0035 and 0037 are applied and 503 when 0037 is missing', async () => {
    expect((await healthGET()).status).toBe(200);
    sqlite.exec('DROP TABLE privacy_request_confirmations');
    const res = await healthGET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });
});
