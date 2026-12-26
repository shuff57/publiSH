// Email campaigns, step 1 (migration 0087, lib/email-suppression.ts): the keyed fingerprint kept after leaving, the
// sign-up refusing bounced/complained addresses without saying so, rejoining, per-send leave tokens, the RFC 8058
// one-click endpoint, where that route exists, and the privacy policy's words.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const nl = await import('@/lib/newsletter');
const sup = await import('@/lib/email-suppression');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { setSiteKey } = await import('@/lib/site');
const route = await import('@/app/api/newsletter/unsubscribe/route');
const { showcaseAllows } = await import('@/lib/showcase');
const { MAIL_PART_UPDATED, policyDate } = await import('@/lib/privacy-kinds');
const { pauseKind } = await import('@/lib/site-pause');
const { isGatedPath } = await import('@/lib/shop-gate');
const { default: PrivacyPage } = await import('@/app/privacy/page');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];
const suppressed = () => q<{ email_hash: string; reason: string }>('SELECT email_hash, reason FROM email_suppressed ORDER BY reason');
const listed = () => q<{ email: string }>('SELECT email FROM newsletter_subscribers').map((r) => r.email);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testdiner');
  process.env.AUTH_SECRET = SECRET;
  delete process.env.PREVIEW;
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
});

async function join(email: string) {
  const sent: { confirmToken: string; leaveToken: string }[] = [];
  const r = await nl.joinList(db(), { email, page: '/' }, async (a) => {
    sent.push(a);
    return true;
  });
  return { r, sent };
}
async function member(email: string) {
  const j = await join(email);
  expect(await nl.confirmJoin(db(), j.sent[0].confirmToken)).toBe(email);
  return j;
}

describe('the fingerprint', () => {
  it('is keyed per site, never the address or its bare SHA-256', async () => {
    const fp = await sup.fingerprint(' Ana@Example.com ');
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(fp).toBe(await sup.fingerprint('ana@example.com'));
    expect(fp).not.toBe(createHash('sha256').update('ana@example.com').digest('hex'));
    // Another site with the same secret, or this site with another secret: another fingerprint.
    expect(await sup.fingerprint('ana@example.com', await sup.suppressionKey(SECRET, 'testcandles'))).not.toBe(fp);
    expect(await sup.fingerprint('ana@example.com', await sup.suppressionKey(SECRET.replace('x', 'y'), 'testdiner'))).not.toBe(fp);
    expect(await sup.fingerprint('ana@example.com', await sup.suppressionKey(SECRET, 'testdiner'))).toBe(fp);
  });

  it('without a usable AUTH_SECRET there is none at all, and leaving still deletes the address', async () => {
    const a = await member('ana@example.com');
    delete process.env.AUTH_SECRET;
    expect(await sup.suppressionKey()).toBeNull();
    expect(await sup.suppressionKey('short')).toBeNull();
    expect(await sup.fingerprint('ana@example.com')).toBeNull();
    expect(await nl.leaveList(db(), a.sent[0].leaveToken)).toBe(true);
    expect(listed()).toEqual([]);
    expect(suppressed()).toEqual([]);
    // And sign-up still works.
    expect((await join('ben@example.com')).sent).toHaveLength(1);
  });
});

describe('leaving and being removed', () => {
  it('leaving by the confirmation email link deletes the address and keeps only its fingerprint (left)', async () => {
    const a = await member('ana@example.com');
    expect(await nl.leaveList(db(), a.sent[0].leaveToken)).toBe(true);
    expect(listed()).toEqual([]);
    expect(suppressed()).toEqual([{ email_hash: await sup.fingerprint('ana@example.com'), reason: 'left' }]);
    expect(JSON.stringify(q('SELECT * FROM email_suppressed'))).not.toMatch(/ana|example/i);
    // A spent or unknown link changes nothing.
    expect(await nl.leaveList(db(), a.sent[0].leaveToken)).toBe(false);
    expect(await nl.leaveList(db(), 'x'.repeat(64))).toBe(false);
    expect(suppressed()).toHaveLength(1);
  });

  it('removed by hand in Admin → Contacts keeps the fingerprint (removed); an address not on the list adds none', async () => {
    await member('ben@example.com');
    expect(await nl.removeFromList(db(), 'BEN@example.com')).toBe(true);
    expect(listed()).toEqual([]);
    expect(suppressed()).toEqual([{ email_hash: await sup.fingerprint('ben@example.com'), reason: 'removed' }]);
    expect(await nl.removeFromList(db(), 'nobody@example.com')).toBe(false);
    expect(suppressed()).toHaveLength(1);
  });

  it('a bounced or complained fingerprint is never turned back into left or removed', async () => {
    const a = await member('ana@example.com');
    await sup.suppress(db(), 'ana@example.com', 'bounced');
    await nl.leaveList(db(), a.sent[0].leaveToken);
    expect(suppressed().map((r) => r.reason)).toEqual(['bounced']);
    await sup.suppress(db(), 'ana@example.com', 'removed');
    expect(suppressed().map((r) => r.reason)).toEqual(['bounced']);
    await sup.suppress(db(), 'ana@example.com', 'complained');
    expect(suppressed().map((r) => r.reason)).toEqual(['complained']);
    await sup.suppress(db(), 'ana@example.com', 'bounced');
    expect(suppressed().map((r) => r.reason)).toEqual(['complained']);
  });
});

describe('signing up again', () => {
  it('bounced or complained: no confirmation email, the same ok, and nothing stored', async () => {
    await sup.suppress(db(), 'ana@example.com', 'bounced');
    await sup.suppress(db(), 'cy@example.com', 'complained');
    for (const email of ['Ana@example.com', 'cy@example.com']) {
      const { r, sent } = await join(email);
      expect(r).toEqual({ ok: true });
      expect(sent).toHaveLength(0);
    }
    expect(listed()).toEqual([]);
    // The same answer as an address already on the list.
    await member('dee@example.com');
    expect((await join('dee@example.com')).r).toEqual({ ok: true });
  });

  it('left or removed may rejoin; confirming deletes the fingerprint', async () => {
    const a = await member('ana@example.com');
    await nl.leaveList(db(), a.sent[0].leaveToken);
    await member('ben@example.com');
    await nl.removeFromList(db(), 'ben@example.com');
    expect(suppressed()).toHaveLength(2);

    const again = await join('ana@example.com');
    expect(again.sent).toHaveLength(1);
    // Waiting to confirm: still suppressed.
    expect(suppressed()).toHaveLength(2);
    await nl.confirmJoin(db(), again.sent[0].confirmToken);
    expect(suppressed()).toEqual([{ email_hash: await sup.fingerprint('ben@example.com'), reason: 'removed' }]);

    await member('ben@example.com');
    expect(suppressed()).toEqual([]);
  });

  it('an older link does not confirm a bounced or complained address, and the mark stays (owner, 2026-12-11)', async () => {
    const a = await join('ana@example.com');
    const c = await join('cy@example.com');
    await sup.suppress(db(), 'ana@example.com', 'bounced');
    await sup.suppress(db(), 'cy@example.com', 'complained');
    expect(await nl.confirmJoin(db(), a.sent[0].confirmToken)).toBeNull();
    expect(await nl.confirmJoin(db(), c.sent[0].confirmToken)).toBeNull();
    expect(await nl.listSubscribers(db())).toEqual([]);
    expect(suppressed().map((r) => r.reason)).toEqual(['bounced', 'complained']);
    // Another address with a fingerprint left behind still confirms.
    const b = await join('ben@example.com');
    expect(await nl.confirmJoin(db(), b.sent[0].confirmToken)).toBe('ben@example.com');
  });
});

describe('per-send leave links', () => {
  it('are stored as hashes only, one per address per campaign', async () => {
    await member('ana@example.com');
    const t1 = await nl.newSendLeaveToken(db(), 1, 'Ana@example.com');
    const t2 = await nl.newSendLeaveToken(db(), 2, 'ana@example.com');
    const rows = q<{ campaign_id: number; email: string; leave_hash: string }>('SELECT campaign_id, email, leave_hash FROM email_sends ORDER BY campaign_id');
    expect(rows.map((r) => [r.campaign_id, r.email])).toEqual([[1, 'ana@example.com'], [2, 'ana@example.com']]);
    expect(t1).toMatch(/^[\w-]{64,}$/);
    expect(JSON.stringify(rows)).not.toContain(t1);
    expect(JSON.stringify(rows)).not.toContain(t2);
    // The same campaign again (a retried batch): no second token, and the link already sent keeps working.
    expect(await nl.newSendLeaveToken(db(), 1, 'ana@example.com')).toBeNull();
    expect(q('SELECT 1 FROM email_sends')).toHaveLength(2);
    expect(await nl.leaveBySend(db(), t1!)).toBe(true);
    expect(listed()).toEqual([]);
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
    expect(suppressed()).toEqual([{ email_hash: await sup.fingerprint('ana@example.com'), reason: 'left' }]);
  });

  it('go with a deletion request', async () => {
    await member('ana@example.com');
    await nl.newSendLeaveToken(db(), 1, 'ana@example.com');
    await deleteDataByEmail(db(), 'ana@example.com');
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
  });

  it('leaving by hand or by the confirmation link deletes the address from email_sends too', async () => {
    const a = await member('ana@example.com');
    await nl.newSendLeaveToken(db(), 1, 'ana@example.com');
    await nl.leaveList(db(), a.sent[0].leaveToken);
    await member('ben@example.com');
    await nl.newSendLeaveToken(db(), 1, 'ben@example.com');
    await nl.removeFromList(db(), 'ben@example.com');
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
  });
});

describe('the one-click endpoint (RFC 8058)', () => {
  const url = (token = '') => `https://testdiner.example/api/newsletter/unsubscribe${token ? `?token=${token}` : ''}`;
  const oneClick = (token: string, headers: Record<string, string> = {}) =>
    route.POST(new Request(url(token), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: 'List-Unsubscribe=One-Click' }));

  it('a mail app’s POST, with no cookie and a foreign or missing Origin, takes the address off', async () => {
    await member('ana@example.com');
    const token = (await nl.newSendLeaveToken(db(), 7, 'ana@example.com'))!;
    const res = await oneClick(token, { origin: 'https://mail.example.net' });
    expect(res.status).toBe(200);
    expect(listed()).toEqual([]);
    expect(suppressed().map((r) => r.reason)).toEqual(['left']);
    // No Origin at all, and the same token again: still 200.
    expect((await oneClick(token)).status).toBe(200);
  });

  it('answers 200 for an unknown or malformed token, and changes nothing', async () => {
    await member('ana@example.com');
    expect((await oneClick('z'.repeat(64))).status).toBe(200);
    expect((await oneClick('short')).status).toBe(200);
    expect((await oneClick('')).status).toBe(200);
    expect(listed()).toEqual(['ana@example.com']);
    expect(suppressed()).toEqual([]);
  });

  it('the GET only shows a button that POSTs; the button’s form works', async () => {
    await member('ana@example.com');
    const token = (await nl.newSendLeaveToken(db(), 7, 'ana@example.com'))!;
    const page = await route.GET(new Request(url(token)));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/api/newsletter/unsubscribe"');
    expect(html).toContain(`value="${token}"`);
    expect(listed()).toEqual(['ana@example.com']);
    expect(suppressed()).toEqual([]);

    const form = new FormData();
    form.set('token', token);
    const res = await route.POST(new Request(url(), { method: 'POST', body: form }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Your address has been deleted');
    expect(listed()).toEqual([]);
  });

  it('exists on client sites only: a redirect on publiSH’s demos, open while paused or before going live', () => {
    const p = '/api/newsletter/unsubscribe';
    expect(showcaseAllows(p)).toBe(false);
    expect(pauseKind({ BILLING: 'live' }, p)).toBeNull();
    expect(isGatedPath(p)).toBe(false);
  });
});

describe('the privacy policy', () => {
  const text = async () => {
    const el = (await PrivacyPage({})) as ReactElement<{ children: ReactElement }>;
    return renderToStaticMarkup(el.props.children).replace(/<[^>]+>/g, '').replace(/&rsquo;/g, '’');
  };
  const dated = /Last updated ([A-Z][a-z]+ \d+, \d{4})/;

  it('says the fingerprint is kept with no expiry, only where the email list shows, and dates that part', async () => {
    const before = await text();
    // (The review email's "Don't ask me again" fingerprint, 0102, is described with the Guest Book on every site.)
    expect(before).not.toMatch(/one-way fingerprint|fingerprint of your address described above/);
    const wordsDate = before.match(dated)?.[1];
    expect(wordsDate).toBeTruthy();

    await member('ana@example.com');
    await nl.listPolicy(db());
    // The list appeared long ago: the date is the part's own, December 11, 2026 (or the words' date if newer).
    sqlite.exec(`UPDATE newsletter_state SET changed_at = '2026-01-01 00:00:00'`);
    const t = await text();
    expect(t).toContain('we keep only a one-way fingerprint of it (a keyed code that cannot be turned back into the address), with no expiry, so we don’t add you back unless you sign up and confirm again; confirming deletes the fingerprint.');
    // It never promises "we do not email you again": someone who left may sign up and get a confirmation email.
    expect(t).not.toMatch(/do not email you again/);
    expect(t).toContain('When you leave, we keep only the fingerprint of your address described above, with no expiry.');
    expect(t).toContain('If you left our email list, the fingerprint of your address described above stays, so we don’t add you back unless you sign up and confirm again.');
    // The list's part last changed on MAIL_PART_UPDATED (step 6: send records, the sender, no tracking).
    const mailPart = policyDate(MAIL_PART_UPDATED);
    expect(t.match(dated)?.[1]).toBe(new Date(wordsDate!) > new Date(`${MAIL_PART_UPDATED}T12:00:00Z`) ? wordsDate : mailPart);
    // Sending campaigns is step 2: the list's part does not claim it yet ("utm_campaign" elsewhere is about links).
    expect(t.slice(t.indexOf('Email list:'), t.indexOf('Data requests:'))).not.toMatch(/campaign/i);
  });

  it('keeps describing the list after the last person leaves, because their fingerprint is kept', async () => {
    const a = await member('ana@example.com');
    expect((await nl.listPolicy(db())).on).toBe(true);
    await nl.leaveList(db(), a.sent[0].leaveToken);
    expect(listed()).toEqual([]);
    expect((await nl.listPolicy(db())).on).toBe(true);
    expect(await text()).toContain('we keep only a one-way fingerprint of it');
    // Once nothing is kept (no list, no fingerprint, no sign-up on a page) the part goes.
    sqlite.exec('DELETE FROM email_suppressed');
    expect((await nl.listPolicy(db())).on).toBe(false);
  });

  it('a database without 0087 still answers from the list and the pages', async () => {
    await member('ana@example.com');
    sqlite.exec('DROP TABLE email_suppressed');
    expect((await nl.listPolicy(db())).on).toBe(true);
    sqlite.exec('DELETE FROM newsletter_subscribers');
    expect((await nl.listPolicy(db())).on).toBe(false);
    // Nobody on the list, but a page offers the sign-up: still on.
    sqlite
      .prepare('INSERT INTO site_pages (key, published, published_at) VALUES (?, ?, CURRENT_TIMESTAMP)')
      .run('home', JSON.stringify({ version: 1, sections: [{ id: 'n', type: 'newsletter', content: {}, layout: {} }] }));
    expect((await nl.listPolicy(db())).on).toBe(true);
  });
});
