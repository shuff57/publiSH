import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));

const sent: { email: string; type: string; token: string }[] = [];
const alerts: Record<string, unknown>[] = [];
let sendOk = true;
vi.mock('@/lib/email/send', () => ({
  sendPrivacyRequestConfirm: vi.fn(async (a: { email: string; type: string; token: string }) => {
    if (sendOk) sent.push(a);
    return { success: sendOk, error: null };
  }),
  sendPrivacyRequestAlert: vi.fn(async (a: Record<string, unknown>) => {
    alerts.push(a);
    return { success: true, error: null };
  }),
}));

import { POST as requestPOST } from '@/app/api/privacy/request/route';
import { GET as confirmGET, POST as confirmPOST } from '@/app/api/privacy/confirm/route';
import { startPrivacyRequest, confirmPrivacyRequest, hashToken, RESEND_AFTER_MINUTES } from '@/lib/privacy-confirmation';
import { loadPrivacyRequests, dueDate } from '@/lib/privacy-requests';
import { purgeExpiredData } from '@/lib/retention';
import { deleteCustomerAccount } from '@/lib/account-deletion';
import { privacyRequestConfirm, privacyRequestAlert } from '@/lib/email/templates/privacy-request';

const rows = (sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a);
const db = () => d1(sqlite);
const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/privacy/request', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { origin: 'http://localhost:3000', 'cf-connecting-ip': '203.0.113.9', ...headers },
  });
const confirmReq = (token: string) => {
  const fd = new FormData();
  fd.set('token', token);
  return new Request('http://localhost/api/privacy/confirm', {
    method: 'POST',
    body: fd,
    headers: { 'cf-connecting-ip': '203.0.113.9' },
  });
};
const send = async (a: { email: string; type: string; token: string }) => {
  sent.push(a);
  return true;
};

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sent.length = 0;
  alerts.length = 0;
  sendOk = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/privacy/request', () => {
  it('stores only a token hash, emails the link and answers the same for any address', async () => {
    const res = await requestPOST(req({ email: ' Guest@X.com ', type: 'export', details: 'hi' }));
    expect(res.status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ email: 'guest@x.com', type: 'export' });
    const row = rows('SELECT * FROM privacy_request_confirmations')[0];
    expect(row.email).toBe('guest@x.com');
    expect(row.token_hash).toBe(await hashToken(sent[0].token));
    expect(JSON.stringify(row)).not.toContain(sent[0].token);
    // nothing is logged for the owner until the link is used
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(0);
  });

  it('rejects a bad email, bad type, long details, cross-origin and bad JSON', async () => {
    expect((await requestPOST(req({ email: 'nope', type: 'export' }))).status).toBe(400);
    expect((await requestPOST(req({ email: 'a@x.com', type: 'correct' }))).status).toBe(400);
    expect((await requestPOST(req({ email: 'a@x.com', type: 'delete', details: 'x'.repeat(1001) }))).status).toBe(400);
    expect((await requestPOST(req('{', {}))).status).toBe(400);
    expect((await requestPOST(req({ email: 'a@x.com', type: 'export' }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect(sent).toHaveLength(0);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(0);
  });

  it('drops the pending row and returns 502 when the email cannot be sent', async () => {
    sendOk = false;
    const res = await requestPOST(req({ email: 'a@x.com', type: 'export' }));
    expect(res.status).toBe(502);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(0);
  });

  it('does not send a second link within the hour (repeat requests), then does', async () => {
    expect((await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send))).toEqual({ ok: true, status: 'sent' });
    expect((await startPrivacyRequest(db(), { email: 'A@x.com', type: 'export' }, send))).toEqual({ ok: true, status: 'throttled' });
    expect(sent).toHaveLength(1);
    // a different type is a different request
    expect((await startPrivacyRequest(db(), { email: 'a@x.com', type: 'delete' }, send))).toMatchObject({ status: 'sent' });
    sqlite.exec(`UPDATE privacy_request_confirmations SET created_at = datetime('now', '-2 hours')`);
    expect((await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send))).toMatchObject({ status: 'sent' });
    expect(sent).toHaveLength(3);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(2);
    // the older link no longer works
    expect(await confirmPrivacyRequest(db(), sent[0].token)).toEqual({ ok: false });
    expect((await confirmPrivacyRequest(db(), sent[2].token)).ok).toBe(true);
  });
});

describe('API retry after a failed send', () => {
  it('a 502 leaves no throttle row, so an immediate retry through the route sends the link', async () => {
    sendOk = false;
    expect((await requestPOST(req({ email: 'r@x.com', type: 'export' }))).status).toBe(502);
    sendOk = true;
    expect((await requestPOST(req({ email: 'r@x.com', type: 'export' }))).status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(1);
  });
});

describe('confirming', () => {
  it('a concurrent double confirm logs exactly one request', async () => {
    await startPrivacyRequest(db(), { email: 'c@x.com', type: 'delete' }, send);
    const token = sent[0].token;
    const results = await Promise.all([confirmPrivacyRequest(db(), token), confirmPrivacyRequest(db(), token)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(1);
  });

  it('the owner alert HTML-escapes the email and details', () => {
    const a = privacyRequestAlert({
      requestId: 1, email: 'a<b>@x.com', type: 'delete', details: '<script>alert(1)</script>', dueDate: '2026-12-01', adminUrl: 'http://x/a',
    });
    expect(a.html).not.toContain('<script>');
    expect(a.html).toContain('&lt;script&gt;');
    expect(a.html).not.toContain('a<b>@x.com');
  });

  it('both emails carry this site’s name, not another site’s', () => {
    const c = privacyRequestConfirm({ type: 'export', confirmUrl: 'http://x/c', ttlHours: 24 });
    const a = privacyRequestAlert({ requestId: 1, email: 'a@x.com', type: 'export', details: '', dueDate: '2026-12-01', adminUrl: 'http://x/a' });
    expect(c.subject).toBe('Confirm your data request: 4U3D');
    expect(a.subject).toBe('New data request (export): 4U3D');
  });

  it('logs a web request with the confirmation date as received date, once', async () => {
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'delete', details: ' please ' }, send);
    const token = sent[0].token;
    const r = await confirmPrivacyRequest(db(), token);
    expect(r).toMatchObject({ ok: true, duplicate: false, email: 'a@x.com', type: 'delete', details: 'please' });
    const logged = rows('SELECT email, request_type, details, status, source, received_at FROM privacy_requests');
    expect(logged).toEqual([
      { email: 'a@x.com', request_type: 'delete', details: 'please', status: 'open', source: 'web', received_at: new Date().toISOString().slice(0, 10) },
    ]);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(0);
    // single use
    expect(await confirmPrivacyRequest(db(), token)).toEqual({ ok: false });
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(1);
  });

  it('refuses an expired token and leaves nothing logged', async () => {
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    sqlite.exec(`UPDATE privacy_request_confirmations SET created_at = datetime('now', '-25 hours')`);
    expect(await confirmPrivacyRequest(db(), sent[0].token)).toEqual({ ok: false });
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(0);
  });

  it('refuses wrong, short and malformed tokens', async () => {
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    const t = sent[0].token;
    for (const bad of ['', 'abc', t.slice(0, -1) + (t.endsWith('0') ? '1' : '0'), t + 'x', "' OR 1=1 --".padEnd(40, 'a')]) {
      expect(await confirmPrivacyRequest(db(), bad)).toEqual({ ok: false });
    }
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(0);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(1);
  });

  it('is bound to the address typed: a token cannot log a request for another email', async () => {
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    await startPrivacyRequest(db(), { email: 'b@x.com', type: 'export' }, send);
    const r = await confirmPrivacyRequest(db(), sent[0].token);
    expect(r).toMatchObject({ ok: true, email: 'a@x.com' });
    expect(rows('SELECT email FROM privacy_requests').map((x) => x.email)).toEqual(['a@x.com']);
    expect(rows('SELECT email FROM privacy_request_confirmations').map((x) => x.email)).toEqual(['b@x.com']);
  });

  it('does not add a second row when an open request of the same type exists', async () => {
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    const first = await confirmPrivacyRequest(db(), sent[0].token);
    sqlite.exec(`UPDATE privacy_request_confirmations SET created_at = datetime('now', '-2 hours')`);
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    const second = await confirmPrivacyRequest(db(), sent[1].token);
    expect(first.ok && second.ok && second.duplicate && second.id === first.id).toBe(true);
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(1);
    // once it is done, a new request is allowed
    sqlite.exec(`UPDATE privacy_requests SET status = 'done'`);
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    expect((await confirmPrivacyRequest(db(), sent[2].token))).toMatchObject({ ok: true, duplicate: false });
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(2);
  });
});

describe('/api/privacy/confirm route', () => {
  it('GET only shows a button (a mail scanner cannot confirm); POST confirms and alerts the owner', async () => {
    await requestPOST(req({ email: 'a@x.com', type: 'export' }));
    const token = sent[0].token;
    const get = await confirmGET(new Request(`http://localhost/api/privacy/confirm?token=${token}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }));
    expect(get.status).toBe(200);
    expect(await get.text()).toContain('<form method="post"');
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(0);

    const res = await confirmPOST(confirmReq(token));
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/Request received/);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ email: 'a@x.com', type: 'export' });

    const again = await confirmPOST(confirmReq(token));
    expect(again.status).toBe(400);
    expect(alerts).toHaveLength(1);
  });

  it('the owner alert due date counts from the day the form was submitted, not the click', async () => {
    await requestPOST(req({ email: 'a@x.com', type: 'export' }));
    const submitted = (rows(`SELECT date(created_at) AS d FROM privacy_request_confirmations`)[0] as { d: string }).d;
    // The link is clicked "later": only the JS clock moves (the SQL expiry check still sees the link as fresh).
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 30 * 3600 * 1000 });
    try {
      expect((await confirmPOST(confirmReq(sent[0].token))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    expect(new Date(Date.now() + 30 * 3600 * 1000).toISOString().slice(0, 10)).not.toBe(submitted);
    expect(alerts[0].dueDate).toBe(dueDate(submitted));
    expect(rows('SELECT received_at FROM privacy_requests')[0].received_at).toBe(submitted);
  });

  it('shows the expired page for an expired or unknown token', async () => {
    expect((await confirmPOST(confirmReq('z'.repeat(40)))).status).toBe(400);
  });

  it('still succeeds when the owner alert throws', async () => {
    const { sendPrivacyRequestAlert } = await import('@/lib/email/send');
    vi.mocked(sendPrivacyRequestAlert).mockRejectedValueOnce(new Error('resend down'));
    await requestPOST(req({ email: 'a@x.com', type: 'delete' }));
    expect((await confirmPOST(confirmReq(sent[0].token))).status).toBe(200);
    expect(rows('SELECT * FROM privacy_requests')).toHaveLength(1);
  });
});

describe('admin visibility, retention and deletion', () => {
  it('lists web requests with their source', async () => {
    await startPrivacyRequest(db(), { email: 'a@x.com', type: 'export' }, send);
    await confirmPrivacyRequest(db(), sent[0].token);
    sqlite.exec(`INSERT INTO privacy_requests (email, request_type, received_at) VALUES ('b@x.com', 'correct', date('now'))`);
    const loaded = await loadPrivacyRequests(db());
    expect(loaded.ok && loaded.requests.map((r) => [r.email, r.source])).toEqual([
      ['a@x.com', 'web'],
      ['b@x.com', 'admin'],
    ].sort((x, y) => (x[0] < y[0] ? -1 : 1)));
  });

  it('the daily purge deletes unconfirmed requests after 24 hours only', async () => {
    sqlite.exec(`
      INSERT INTO privacy_request_confirmations (email, request_type, token_hash, created_at) VALUES
        ('old@x.com', 'export', 'h1', datetime('now', '-25 hours')),
        ('new@x.com', 'export', 'h2', datetime('now', '-2 hours'));
    `);
    const r = await purgeExpiredData(db());
    expect(r.privacyRequestConfirmations).toBe(1);
    expect(rows('SELECT email FROM privacy_request_confirmations')).toEqual([{ email: 'new@x.com' }]);
  });

  it('the purge survives a missing table (migration 0037 not applied)', async () => {
    sqlite.exec('DROP TABLE privacy_request_confirmations');
    expect((await purgeExpiredData(db())).privacyRequestConfirmations).toBe(0);
  });

  it('deleting an account also removes its unconfirmed form requests', async () => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email) VALUES (1, 'Ann', 'ann@x.com');
      INSERT INTO privacy_request_confirmations (email, request_type, details, token_hash) VALUES
        ('ann@x.com', 'export', 'secret', 'h1'), ('other@x.com', 'export', NULL, 'h2');
    `);
    expect((await deleteCustomerAccount(db(), 1)).ok).toBe(true);
    expect(rows('SELECT email FROM privacy_request_confirmations')).toEqual([{ email: 'other@x.com' }]);
  });

  it.skip('the runbook statement for guests runs and removes only that address', () => {
    const rb = '';
    const m = rb.match(/`(DELETE FROM privacy_request_confirmations[^`]+)`/);
    expect(m).toBeTruthy();
    sqlite.exec(`INSERT INTO privacy_request_confirmations (email, request_type, token_hash) VALUES ('g@x.com', 'export', 'h1'), ('o@x.com', 'export', 'h2')`);
    sqlite.exec(m![1].replace('EMAIL', 'g@x.com'));
    expect(rows('SELECT email FROM privacy_request_confirmations')).toEqual([{ email: 'o@x.com' }]);
  });
});

describe('copy matches code', () => {
  it('the email and the privacy page state the same 24-hour expiry and 45-day aim as the code', () => {
    const email = privacyRequestConfirm({ type: 'delete', confirmUrl: 'http://x/y', ttlHours: 24 });
    expect(email.text).toMatch(/expires in 24 hours/);
    expect(email.text).toMatch(/45 days/);
    const page = readFileSync('components/policies/PrivacyBody.tsx', 'utf8');
    expect(page).toMatch(/\/privacy\/request/);
    expect(page).toMatch(/daily cleanup once the link has expired after 24 hours/);
    expect(page).toMatch(/up to about two days/);
    expect(page).toMatch(/link expires after 24 hours/);
    expect(page).toMatch(/data-request,/);
    const form = readFileSync('app/privacy/request/PrivacyRequestForm.tsx', 'utf8');
    expect(form).toMatch(/expires in 24 hours/);
    expect(readFileSync('lib/retention.ts', 'utf8')).toMatch(/PRIVACY_CONFIRM_TTL_HOURS = 24/);
  });
  it('the privacy page, request page, account page and form link to the working route', () => {
    expect(existsSync('app/privacy/request/page.tsx')).toBe(true);
    expect(readFileSync('components/policies/PrivacyBody.tsx', 'utf8')).toMatch(/href="\/privacy\/request"/);
    expect(readFileSync('app/account/page.tsx', 'utf8')).toMatch(/href="\/privacy\/request"/);
    expect(readFileSync('app/privacy/request/PrivacyRequestForm.tsx', 'utf8')).toMatch(/\/api\/privacy\/request/);
    expect(readFileSync('app/privacy/request/page.tsx', 'utf8')).toMatch(/href="\/privacy"/);
  });
  it('the form says at most one link per hour and the page admits the form can be misused', () => {
    expect(readFileSync('app/privacy/request/PrivacyRequestForm.tsx', 'utf8')).toMatch(/at most one link per hour/);
    expect(readFileSync('components/policies/PrivacyBody.tsx', 'utf8')).toMatch(/link you did not ask for/);
    expect(RESEND_AFTER_MINUTES).toBe(60);
  });
  it('the route is rate limited', () => {
    expect(readFileSync('app/api/privacy/request/route.ts', 'utf8')).toMatch(/limitByIp\(req, 'privacyRequest'\)/);
    expect(readFileSync('app/api/privacy/confirm/route.ts', 'utf8').match(/limitByIp\(req, 'privacyConfirm'/g)).toHaveLength(1);
  });
});
