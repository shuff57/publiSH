// The email list behind the "Email sign-up" section (lib/newsletter.ts, migration 0058): double opt-in,
// leaving, the daily cleanup, Admin → Contacts, the CSV, and the privacy policy's part and date.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const nl = await import('@/lib/newsletter');
const { purgeExpiredData } = await import('@/lib/retention');
const { listPeople, getPerson } = await import('@/lib/contacts');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { default: PrivacyPage } = await import('@/app/privacy/page');
const { POST: signup } = await import('@/app/api/newsletter/route');
const { setSiteKey } = await import('@/lib/site');
const { MAKER_WORDING, policyUpdated } = await import('@/lib/privacy-kinds');

const db = () => d1(sqlite);
const ago = (sql: string) => sqlite.exec(sql);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('3d4u');
  delete process.env.PREVIEW;
});
afterEach(() => setSiteKey(undefined));

/** Signs up and returns the tokens the confirmation email would carry. */
async function join(email: string, sendOk = true) {
  const sent: { confirmToken: string; leaveToken: string }[] = [];
  const r = await nl.joinList(db(), { email, page: '/maker' }, async (a) => {
    sent.push(a);
    return sendOk;
  });
  return { r, sent };
}

describe('joining the list', () => {
  it('joins only by the emailed link, once, before it expires', async () => {
    const { r, sent } = await join(' Ana@Example.com ');
    expect(r).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(await nl.listSubscribers(db())).toEqual([]);
    expect(await nl.confirmJoin(db(), sent[0].confirmToken)).toBe('ana@example.com');
    expect(await nl.confirmJoin(db(), sent[0].confirmToken)).toBeNull();
    expect((await nl.listSubscribers(db())).map((s) => [s.email, s.page])).toEqual([['ana@example.com', '/maker']]);

    const late = await join('ben@example.com');
    ago(`UPDATE newsletter_subscribers SET confirm_sent_at = datetime('now', '-8 days') WHERE email = 'ben@example.com'`);
    expect(await nl.confirmJoin(db(), late.sent[0].confirmToken)).toBeNull();
  });

  it('answers the same for someone already on the list, and sends one email an hour at most', async () => {
    const first = await join('ana@example.com');
    expect((await join('ana@example.com')).sent).toHaveLength(0);
    await nl.confirmJoin(db(), first.sent[0].confirmToken);
    const again = await join('ana@example.com');
    expect(again.r).toEqual({ ok: true });
    expect(again.sent).toHaveLength(0);
    // An hour later a waiting address gets a fresh link; the old one stops working.
    const waiting = await join('cy@example.com');
    ago(`UPDATE newsletter_subscribers SET confirm_sent_at = datetime('now', '-2 hours') WHERE email = 'cy@example.com'`);
    const fresh = await join('cy@example.com');
    expect(fresh.sent).toHaveLength(1);
    expect(await nl.confirmJoin(db(), waiting.sent[0].confirmToken)).toBeNull();
    expect(await nl.confirmJoin(db(), fresh.sent[0].confirmToken)).toBe('cy@example.com');
  });

  it('refuses a bad address, and keeps nothing when the email cannot be sent', async () => {
    expect((await nl.joinList(db(), { email: 'not an email' }, async () => true)).ok).toBe(false);
    const { r } = await join('dee@example.com', false);
    expect(r).toMatchObject({ ok: false, status: 502 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM newsletter_subscribers').all()[0]).toEqual({ n: 0 });
  });

  it('leaves by the link, and the owner can take someone off', async () => {
    const a = await join('ana@example.com');
    await nl.confirmJoin(db(), a.sent[0].confirmToken);
    expect(await nl.leaveList(db(), a.sent[0].leaveToken)).toBe(true);
    expect(await nl.leaveList(db(), a.sent[0].leaveToken)).toBe(false);
    const b = await join('ben@example.com');
    await nl.confirmJoin(db(), b.sent[0].confirmToken);
    expect(await nl.removeFromList(db(), 'BEN@example.com')).toBe(true);
    expect(await nl.listSubscribers(db())).toEqual([]);
  });

  it('the form says no on a preview and on publiSH’s demos, and ignores bots', async () => {
    const req = (body: object) => new Request('http://localhost/api/newsletter', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });
    process.env.PREVIEW = 'open';
    const res = await signup(req({ email: 'ana@example.com' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe(nl.NOT_HERE);
    delete process.env.PREVIEW;
    setSiteKey('showcase');
    expect((await signup(req({ email: 'ana@example.com' }))).status).toBe(409);
    setSiteKey('3d4u');
    expect((await signup(req({ email: 'ana@example.com', website: 'spam.example' }))).status).toBe(201);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM newsletter_subscribers').all()[0]).toEqual({ n: 0 });
  });
});

describe('around the list', () => {
  it('the daily cleanup drops sign-ups never confirmed, and keeps the list', async () => {
    const a = await join('ana@example.com');
    await nl.confirmJoin(db(), a.sent[0].confirmToken);
    await join('ben@example.com');
    ago(`UPDATE newsletter_subscribers SET confirm_sent_at = datetime('now', '-8 days'), created_at = datetime('now', '-8 days')`);
    const r = await purgeExpiredData(db());
    expect(r.newsletterPending).toBe(1);
    expect((await nl.listSubscribers(db())).map((s) => s.email)).toEqual(['ana@example.com']);
  });

  it('shows on the list in Admin → Contacts, and goes with a deletion request', async () => {
    const a = await join('ana@example.com');
    await nl.confirmJoin(db(), a.sent[0].confirmToken);
    await join('ben@example.com');
    const people = await listPeople(db(), { status: 'newsletter' });
    expect(people.map((p) => [p.email, p.newsletter])).toEqual([['ana@example.com', true]]);
    expect((await getPerson(db(), 'ana@example.com'))?.timeline.map((t) => t.kind)).toEqual(['newsletter']);
    await deleteDataByEmail(db(), 'ana@example.com');
    expect(await nl.listSubscribers(db())).toEqual([]);
  });

  it('the CSV never lets a spreadsheet run a cell as a formula', () => {
    expect(nl.csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    const csv = nl.subscribersCsv([{ email: 'ana@example.com', joinedAt: '2026-12-08 10:00:00', page: '/' }]);
    expect(csv).toBe('﻿"email","joined","signed_up_on"\r\n"ana@example.com","2026-12-08","/"\r\n');
  });
});

describe('the privacy policy', () => {
  const text = async () => {
    const el = (await PrivacyPage({})) as ReactElement<{ children: ReactElement }>;
    return renderToStaticMarkup(el.props.children).replace(/<[^>]+>/g, '').replace(/&rsquo;/g, '’');
  };
  const publishWith = (hidden: boolean) =>
    sqlite.prepare('INSERT OR REPLACE INTO site_pages (key, published, published_at) VALUES (?, ?, CURRENT_TIMESTAMP)').run(
      'maker',
      JSON.stringify({ version: 1, sections: [{ id: 'n', type: 'newsletter', hidden, content: {}, layout: {} }] })
    );

  it('describes the list only while a page offers it or someone is on it, dated the day that changed', async () => {
    expect(await nl.listPolicy(db())).toEqual({ on: false, changedAt: null });
    expect(await text()).not.toContain('Email list:');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM newsletter_state').all()[0]).toEqual({ n: 0 });

    publishWith(true);
    expect((await nl.listPolicy(db())).on).toBe(false);

    publishWith(false);
    const today = new Date().toISOString().slice(0, 10);
    expect(await nl.listPolicy(db())).toEqual({ on: true, changedAt: today });
    const t = await text();
    expect(t).toContain('Email list: if you sign up for our emails');
    expect(t).toContain('An email service: only if you join our email list. We may use one to send the emails; it gets your address only for that.');
    expect(t).toContain('your place on our email list');
    // Dated the day the list appeared, unless the words themselves are newer.
    expect(t).toContain(`Last updated ${policyUpdated(MAKER_WORDING, null, today)}`);
    expect(policyUpdated(MAKER_WORDING, null, '2027-03-04')).toBe('March 4, 2027');

    // The sign-up comes off the page, but someone is still on the list: the part stays.
    const a = await join('ana@example.com');
    await nl.confirmJoin(db(), a.sent[0].confirmToken);
    publishWith(true);
    expect((await nl.listPolicy(db())).on).toBe(true);
    await nl.removeFromList(db(), 'ana@example.com');
    expect((await nl.listPolicy(db())).on).toBe(false);
  });
});
