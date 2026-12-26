// Customer tools 1 (migration 0102): the review email after an order and the contact form auto-reply. Both are service
// messages on the order-email path, off until the client switches them on, in the client's own plain words.
// - Review email: every buyer once per order, N days (3 to 30) after delivery or pickup, never more than LATE_DAYS late,
//   never due before it was switched on, and never to someone who pressed "Don't ask me again" (a keyed fingerprint,
//   honoured on every later order). Fails closed without AUTH_SECRET.
// - Auto-reply: only to the address typed into the form, nothing the visitor typed, once per new message, once a day
//   per address and HOURLY_CAP an hour for the site. Fails closed without AUTH_SECRET.
// - "Don't ask me again" also covers the Google review asks (owner 2026-12-12): the email the day after a class and "Send
//   a review link" both check the same fingerprint, and carry a signed stop link of their own.
// Made-up sites only (helpers/test-sites.ts, plus a made-up site with a form here).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
type Mail = { to: string; subject: string; text: string; html: string; kind: string; replyTo?: string | null; logTo?: string };
const mails = vi.hoisted(() => [] as Mail[]);
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  sendEmail: async (m: Mail) => (mails.push(m), { success: true, error: null }),
}));

const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const se = await import('@/lib/service-emails');
const { sendReviewRequests, LATE_DAYS } = await import('@/lib/review-requests');
const fa = await import('@/lib/form-autoreply');
const { POST: copyRoute } = await import('@/app/api/contact/copy/route');
const { POST: stopRoute } = await import('@/app/api/review/[token]/stop/route');
const adminRoute = await import('@/app/api/admin/service-emails/route');
const { default: StopPage } = await import('@/app/review/[token]/stop/page');
const { POST: sigRoute } = await import('@/app/api/review/stop/[sig]/route');
const { default: SigPage } = await import('@/app/review/stop/[sig]/page');
const rl = await import('@/lib/review-links');
const { POST: linkRoute } = await import('@/app/api/admin/contacts/review-link/route');
const { POST: contactStopRoute } = await import('@/app/api/contact/stop/[sig]/route');
const { default: ContactStopPage } = await import('@/app/contact/stop/[sig]/page');
const { readCopy } = await import('@/lib/contacts');
const { purgeExpiredData } = await import('@/lib/retention');
const { suppress } = await import('@/lib/email-suppression');
const { showcaseAllows } = await import('@/lib/showcase');

// A made-up shop whose contact form sends copies here.
const sites = SITES as Record<string, import('@/lib/sites').SiteConfig>;
sites.testform = { ...sites.testcandles, key: 'testform', name: 'Test Form Studio', contactForm: 'testform', contactCopy: true, emailFrom: { email: 'orders@lefthanddev.com', name: 'Test Form Studio' } };

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const COPY_SECRET = 'c'.repeat(40);
const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];
const NOW = new Date('2026-12-12T12:00:00Z');
const sqlAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');

function migrate(upTo = Infinity) {
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    const n = Number(f.slice(0, 4));
    if (n <= upTo && !(upTo === Infinity && done.has(f))) {
      sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
      done.add(f);
    }
  }
}
let done = new Set<string>();

beforeEach(() => {
  sqlite = openMemoryDb();
  done = new Set();
  setSiteKey('testform');
  process.env.AUTH_SECRET = SECRET;
  process.env.CONTACT_COPY_SECRET = COPY_SECRET;
  session = { user: { id: '1', role: 'admin' } };
  mails.length = 0;
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
  delete process.env.CONTACT_COPY_SECRET;
});

// ---------------------------------------------------------------------------------------------------------------------
// The review email
// ---------------------------------------------------------------------------------------------------------------------

type Sent = { to: string; subject: string; text: string; html: string };
let sent: Sent[];
const env = (over: Record<string, unknown> = {}) => ({ EMAIL: { send: async (m: Sent) => void sent.push(m) }, NEXT_PUBLIC_SITE_URL: 'https://testform.example', AUTH_SECRET: SECRET, ...over });
let nextId = 1;
/** A delivered order for `email`, delivered `days` ago; returns its id. */
function delivered(email: string, days: number, status = 'delivered'): number {
  const id = nextId++;
  exec(`INSERT INTO customers (name, email) SELECT 'Robin Vale', '${email}' WHERE NOT EXISTS (SELECT 1 FROM customers WHERE email = '${email}')`);
  exec(`INSERT INTO orders (id, customer_id, status, total_amount, delivered_at) VALUES (${id}, (SELECT id FROM customers WHERE email = '${email}'), '${status}', 20, '${sqlAgo(days)}')`);
  return id;
}
const switchOn = (days = 7, since = '2000-01-01 00:00:00') =>
  exec(`INSERT INTO service_emails (kind, enabled, enabled_at, days) VALUES ('review_request', 1, '${since}', ${days})
        ON CONFLICT(kind) DO UPDATE SET enabled = 1, enabled_at = excluded.enabled_at, days = excluded.days`);
const put = (body: unknown, origin = 'http://localhost') =>
  adminRoute.PUT(
    new Request('http://localhost/api/admin/service-emails', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin, 'content-length': String(new TextEncoder().encode(JSON.stringify(body)).length) },
      body: JSON.stringify(body),
    })
  );
const stop = (token: string, origin = 'http://localhost') =>
  stopRoute(new Request(`http://localhost/api/review/${token}/stop`, { method: 'POST', headers: { origin, 'cf-connecting-ip': `198.51.100.${nextId}` } }), { params: Promise.resolve({ token }) });
const tokenOf = (id: number) => rows<{ review_token: string }>(`SELECT review_token FROM orders WHERE id = ${id}`)[0].review_token;

describe('the review email: on, off and the migration', () => {
  beforeEach(() => {
    sent = [];
    nextId = 1;
  });

  it('an unpaid or refunded order alone doesn’t switch it on', async () => {
    migrate(101);
    delivered('robin@example.com', 30, 'refunded');
    delivered('kai@example.com', 30, 'pending_payment');
    migrate();
    expect(rows('SELECT * FROM service_emails')).toEqual([]);
  });

  it('a new site starts with it off: nothing is sent', async () => {
    migrate();
    delivered('robin@example.com', 8);
    expect(rows('SELECT * FROM service_emails')).toEqual([]);
    expect(await sendReviewRequests(db(), env(), NOW)).toMatchObject({ sent: 0, reason: 'off' });
    expect(sent).toEqual([]);
    expect(rows('SELECT review_requested_at FROM orders')).toEqual([{ review_requested_at: null }]);
  });

  it('switched off again: nothing is sent, even though it was on before', async () => {
    migrate();
    switchOn();
    exec(`UPDATE service_emails SET enabled = 0`);
    delivered('robin@example.com', 8);
    expect(await sendReviewRequests(db(), env(), NOW)).toMatchObject({ sent: 0, reason: 'off' });
    expect(sent).toEqual([]);
  });

  it('a site that already had paid orders keeps sending as before: on, 7 days, since always', async () => {
    migrate(101);
    delivered('robin@example.com', 30, 'processing'); // paid, not delivered yet: its review email was still to come
    migrate();
    expect(rows('SELECT kind, enabled, enabled_at, days FROM service_emails')).toEqual([{ kind: 'review_request', enabled: 1, enabled_at: '2000-01-01 00:00:00', days: 7 }]);
  });
});

describe('the review email: when it goes', () => {
  beforeEach(() => {
    migrate();
    sent = [];
    nextId = 1;
  });

  it('goes N days after delivery, once per order, not more than LATE_DAYS after it was due', async () => {
    switchOn(10);
    delivered('a@example.com', 9); // not yet
    const due = delivered('b@example.com', 11);
    delivered('c@example.com', 10 + LATE_DAYS + 1); // too late
    delivered('d@example.com', 12, 'shipped'); // not delivered
    expect(await sendReviewRequests(db(), env(), NOW)).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(sent.map((m) => m.to)).toEqual(['b@example.com']);
    expect(await sendReviewRequests(db(), env(), NOW)).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(rows(`SELECT id FROM orders WHERE review_requested_at IS NOT NULL`)).toEqual([{ id: due }]);
  });

  it('switching on never asks about orders that were due before it', async () => {
    switchOn(7, sqlAgo(0));
    delivered('old@example.com', 8); // due yesterday, before it was switched on
    delivered('new@example.com', 6); // due tomorrow
    expect((await sendReviewRequests(db(), env(), NOW)).sent).toBe(0);
    expect((await sendReviewRequests(db(), env(), new Date(NOW.getTime() + 2 * 86_400_000))).sent).toBe(1);
    expect(sent.map((m) => m.to)).toEqual(['new@example.com']);
  });

  it('uses the client’s words, and carries the review link and the “don’t ask me again” link', async () => {
    switchOn();
    const id = delivered('robin@example.com', 8);
    exec(`UPDATE service_emails SET subject = 'A note from the studio', heading = 'Thank you, truly', body = 'Tell us what worked.

And what didn''t.'`);
    await sendReviewRequests(db(), env(), NOW);
    const t = tokenOf(id);
    expect(sent[0].subject).toBe('A note from the studio');
    expect(sent[0].text).toContain('Thank you, truly');
    expect(sent[0].text).toContain('Hi Robin,');
    expect(sent[0].text).toContain(`https://testform.example/review/${t}`);
    expect(sent[0].text).toContain(`Don't ask me again: https://testform.example/review/${t}/stop`);
    expect(sent[0].html).toContain(`href="https://testform.example/review/${t}/stop"`);
    expect(sent[0].html).toContain('<p style="margin:0 0 14px 0;">And what didn&#39;t.</p>');
  });

  it('fails closed without AUTH_SECRET: nothing sent, nothing claimed', async () => {
    switchOn();
    delivered('robin@example.com', 8);
    expect(await sendReviewRequests(db(), env({ AUTH_SECRET: 'short' }), NOW)).toMatchObject({ sent: 0, reason: expect.stringMatching(/AUTH_SECRET/) });
    expect(rows('SELECT review_requested_at FROM orders')).toEqual([{ review_requested_at: null }]);
  });

  it('skips an address the email list holds as bounced', async () => {
    switchOn();
    delivered('bounce@example.com', 8);
    delivered('fine@example.com', 8);
    await suppress(db(), 'bounce@example.com', 'bounced');
    expect(await sendReviewRequests(db(), env(), NOW)).toEqual({ sent: 1, failed: 0, skipped: 1 });
    expect(sent.map((m) => m.to)).toEqual(['fine@example.com']);
  });
});

describe('“Don’t ask me again”', () => {
  beforeEach(() => {
    migrate();
    sent = [];
    nextId = 1;
  });

  it('opening the link only asks; the button stores a keyed fingerprint, honoured on every later order', async () => {
    switchOn();
    const first = delivered('Robin@Example.com', 8);
    await sendReviewRequests(db(), env(), NOW);
    expect(sent).toHaveLength(1);
    const t = tokenOf(first);
    // The page itself changes nothing (a mail scanner may open it).
    await StopPage({ params: Promise.resolve({ token: t }) });
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
    // Only from the site's own pages.
    expect((await stop(t, 'https://evil.example')).status).toBe(403);
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
    expect((await stop(t)).status).toBe(200);
    const stored = rows<{ email_hash: string }>('SELECT email_hash FROM review_optout');
    expect(stored).toHaveLength(1);
    expect(stored[0].email_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows('SELECT * FROM review_optout'))).not.toMatch(/robin/i);
    // A later order under the same address (written differently) is never asked about; someone else's still is.
    exec(`INSERT INTO customers (name, email) VALUES ('Robin again', ' robin@example.com ')`);
    exec(`INSERT INTO orders (id, customer_id, status, total_amount, delivered_at) VALUES (50, (SELECT max(id) FROM customers), 'delivered', 20, '${sqlAgo(8)}')`);
    delivered('kai@example.com', 8);
    sent = [];
    expect(await sendReviewRequests(db(), env(), NOW)).toEqual({ sent: 1, failed: 0, skipped: 1 });
    expect(sent.map((m) => m.to)).toEqual(['kai@example.com']);
  });

  it('an unknown token is refused; without AUTH_SECRET nothing is stored and the visitor is told', async () => {
    switchOn();
    const id = delivered('robin@example.com', 8);
    await sendReviewRequests(db(), env(), NOW);
    expect((await stop('nope-nope-nope-nope-nope')).status).toBe(404);
    process.env.AUTH_SECRET = 'short';
    expect((await stop(tokenOf(id))).status).toBe(503);
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
  });

  it('is a different key from the email list: stopping review emails never touches the list', async () => {
    switchOn();
    const id = delivered('robin@example.com', 8);
    await sendReviewRequests(db(), env(), NOW);
    await stop(tokenOf(id));
    expect(rows('SELECT * FROM email_suppressed')).toEqual([]);
  });
});

describe('the admin switch', () => {
  beforeEach(() => migrate());
  const review = { kind: 'review_request', enabled: true, days: 7, subject: 'How was it?', heading: 'How was it?', body: 'Tell us.' };

  it('starts off with the starter draft in the site’s name', async () => {
    const r = await adminRoute.GET(new Request('http://localhost/api/admin/service-emails?kind=review_request'));
    const j = (await r.json()) as { data: { enabled: boolean; starter: boolean; subject: string; days: number } };
    expect(j.data).toMatchObject({ enabled: false, starter: true, subject: 'How was your Test Form Studio order?', days: 7 });
  });

  it('only an admin, only from the sign-in address', async () => {
    expect((await put(review, 'https://evil.example')).status).toBe(403);
    session = null;
    expect((await put(review)).status).toBe(401);
    expect(rows('SELECT * FROM service_emails')).toEqual([]);
  });

  it('no offers in either email: no discounts, codes or rewards (whole words only)', async () => {
    for (const kind of ['review_request', 'form_autoreply'])
      for (const body of ['Use code SAVE20 at checkout.', 'Get 20% off your next order.', 'Leave a review for a free gift!', 'A discount for reviewers.', 'Enter our prize draw.', 'Coupons inside.'])
        expect((await put({ ...review, kind, body })).status, `${kind}: ${body}`).toBe(400);
    expect((await put({ ...review, body: 'Your postcode and barcode are on the label.' })).status).toBe(200);
    expect((await put({ ...review, subject: '10 % off' })).status).toBe(400);
  });

  it('days 3 to 30; plain words without links; switching on starts the clock, saving again keeps it', async () => {
    expect((await put({ ...review, days: 2 })).status).toBe(400);
    expect((await put({ ...review, days: 31 })).status).toBe(400);
    expect((await put({ ...review, days: 7.5 })).status).toBe(400);
    expect((await put({ ...review, body: 'Use code SAVE at https://x.example' })).status).toBe(400);
    expect((await put({ ...review, subject: 'Hi <b>there</b>' })).status).toBe(400);
    expect((await put({ ...review, subject: '' })).status).toBe(400);
    expect((await put({ kind: 'campaign', enabled: true })).status).toBe(400);
    expect((await put({ ...review, days: 30 })).status).toBe(200);
    expect(rows<{ days: number }>('SELECT days FROM service_emails')[0].days).toBe(30);
    exec(`UPDATE service_emails SET enabled_at = '2026-01-01 00:00:00'`);
    expect((await put({ ...review, days: 3 })).status).toBe(200);
    expect(rows('SELECT enabled_at FROM service_emails')).toEqual([{ enabled_at: '2026-01-01 00:00:00' }]);
    expect((await put({ ...review, enabled: false })).status).toBe(200);
    expect((await put(review)).status).toBe(200);
    expect(rows<{ enabled_at: string }>('SELECT enabled_at FROM service_emails')[0].enabled_at).not.toBe('2026-01-01 00:00:00');
  });

  it('a line break in the subject can’t add a header', async () => {
    await put({ ...review, subject: 'Hello\r\nBcc: someone' });
    expect(rows('SELECT subject FROM service_emails')).toEqual([{ subject: 'Hello Bcc: someone' }]);
  });

  it('no links in disguise: email addresses, bare domains, invisible characters and look-alike letters', async () => {
    for (const body of ['Write to us at hello@shop', 'See shop.co for more', 'Visit example.com.', 'Use co\u200bde SAVE', 'A disc\u00adount inside', 'w\u2060ww.shop', '２０％ ｏｆｆ today', 'ｈｔｔｐｓ://x'])
      expect((await put({ ...review, body })).status, JSON.stringify(body)).toBe(400);
  });

  it('more offer words: gift cards, offers, “% on”, “free …”', async () => {
    for (const body of ['Free shipping on your next order.', '20% on everything this week.', 'Special offer ends Friday.', 'Buy a gift card.', 'Get it for free.', 'Our offer expires soon.'])
      expect((await put({ ...review, body })).status, body).toBe(400);
  });

  it('ordinary sentences still pass, and so do both starter drafts', async () => {
    for (const body of ['Feel free to reply to this email.', 'We open at 12.30 and it costs $3.50.', 'We offer repairs and alterations.', 'Your postcode and barcode are on the label.', 'Free of charge? No: we only answer messages. e.g. a question, i.e. anything.'])
      expect((await put({ ...review, body })).status, body).toBe(200);
    for (const kind of ['review_request', 'form_autoreply'] as const) {
      const d = se.starterDraft(kind, 'Test Form Studio');
      expect((await put({ ...review, kind, subject: d.subject, heading: d.heading || 'x', body: d.body })).status, kind).toBe(200);
    }
  });

  it('invisible characters are taken out of what is saved (and so sent), not only out of what is checked', async () => {
    expect((await put({ ...review, subject: 'How\u200b was\ufeff it?', body: 'Tell\u00ad us.' })).status).toBe(200);
    expect(rows('SELECT subject, body FROM service_emails')).toEqual([{ subject: 'How was it?', body: 'Tell us.' }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The contact form auto-reply
// ---------------------------------------------------------------------------------------------------------------------

let msgN = 0;
const message = (over: Record<string, unknown> = {}) => ({
  id: `msg-${String(++msgN).padStart(8, '0')}`,
  site: 'testform',
  name: 'Visitor Name Here',
  email: 'visitor@example.com',
  message: 'VISITOR WORDS: please buy cheap pills at spam.example',
  page: 'https://testform.example/custom',
  answers: [],
  ...over,
});
const copy = (body: unknown) =>
  copyRoute(new Request('http://localhost/api/contact/copy', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lhd-contact-copy': COPY_SECRET }, body: JSON.stringify(body) }));
let ipN = 1;
const contactStop = (sig: string, origin = 'http://localhost') =>
  contactStopRoute(new Request(`http://localhost/api/contact/stop/${sig}`, { method: 'POST', headers: { origin, 'cf-connecting-ip': `203.0.113.${ipN++ % 250}` } }), { params: Promise.resolve({ sig }) });
async function policyText() {
  const { loadPrivacyData, PrivacyBody } = await import('@/components/policies/PrivacyBody');
  const { getSitePolicy } = await import('@/lib/privacy-policy');
  const { renderToStaticMarkup } = await import('react-dom/server');
  return renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null))).replace(/<[^>]+>/g, '');
}
const autoOn = () =>
  exec(`INSERT INTO service_emails (kind, enabled, enabled_at, subject, body) VALUES ('form_autoreply', 1, '2026-01-01 00:00:00', 'Got it', 'Thanks for writing. We reply within a few days.')`);

describe('the contact form auto-reply', () => {
  beforeEach(() => migrate());

  it('is off by default: the message is stored, nobody is emailed', async () => {
    expect((await copy(message())).status).toBe(200);
    expect(mails).toEqual([]);
    expect(rows('SELECT COUNT(*) AS n FROM contact_messages')).toEqual([{ n: 1 }]);
  });

  it('goes only to the address on the message, with the client’s words and nothing the visitor typed', async () => {
    autoOn();
    await copy(message());
    expect(mails).toHaveLength(1);
    const m = mails[0];
    expect(m.to).toBe('visitor@example.com');
    expect(m.kind).toBe('form_autoreply');
    expect(m.subject).toBe('Got it');
    expect(m.text).toContain('Thanks for writing. We reply within a few days.');
    expect(m.text).toContain('contact form on Test Form Studio');
    const all = `${m.subject}\n${m.text}\n${m.html}`;
    expect(all).not.toMatch(/Visitor Name|VISITOR WORDS|spam\.example|pills|visitor@example\.com/i);
  });

  it('a retried copy of the same message is not new: no second reply', async () => {
    autoOn();
    const one = message();
    await copy(one);
    // Even with the daily limit out of the way, the same message again is not new.
    exec('DELETE FROM form_autoreplies');
    await copy(one);
    expect(mails).toHaveLength(1);
  });

  it('at most one a day to the same address (however it is written)', async () => {
    autoOn();
    await copy(message());
    await copy(message({ email: 'VISITOR@example.com' }));
    expect(mails).toHaveLength(1);
    const send = vi.fn(async () => ({ success: true }));
    expect(await fa.maybeAutoReply(db(), 'visitor@example.com', send, new Date(Date.now() + 23 * 3_600_000))).toBe('limited');
    expect(await fa.maybeAutoReply(db(), 'visitor@example.com', send, new Date(Date.now() + 25 * 3_600_000))).toBe('sent');
  });

  it(`at most ${fa.HOURLY_CAP} an hour for the whole site`, async () => {
    autoOn();
    const send = vi.fn(async () => ({ success: true }));
    const now = new Date();
    for (let i = 0; i < fa.HOURLY_CAP; i++) expect(await fa.maybeAutoReply(db(), `p${i}@example.com`, send, now)).toBe('sent');
    expect(await fa.maybeAutoReply(db(), 'one-more@example.com', send, now)).toBe('limited');
    expect(await fa.maybeAutoReply(db(), 'one-more@example.com', send, new Date(now.getTime() + 61 * 60_000))).toBe('sent');
  });

  it('keeps only a keyed fingerprint, deleted after two days', async () => {
    autoOn();
    await copy(message());
    const r = rows<{ email_hash: string }>('SELECT email_hash FROM form_autoreplies');
    expect(r[0].email_hash).toMatch(/^[0-9a-f]{64}$/);
    exec(`UPDATE form_autoreplies SET at = datetime('now', '-47 hours')`);
    expect((await purgeExpiredData(db())).formAutoreplies).toBe(0);
    exec(`UPDATE form_autoreplies SET at = datetime('now', '-49 hours')`);
    const purged = await purgeExpiredData(db());
    expect(purged.formAutoreplies).toBe(1);
    expect(rows('SELECT * FROM form_autoreplies')).toEqual([]);
  });

  it('fails closed without AUTH_SECRET', async () => {
    autoOn();
    process.env.AUTH_SECRET = 'short';
    await copy(message());
    expect(mails).toEqual([]);
    expect(rows('SELECT COUNT(*) AS n FROM contact_messages')).toEqual([{ n: 1 }]);
  });

  it('the client’s words can’t carry links', async () => {
    const r = await se.saveServiceEmail(db(), { kind: 'form_autoreply', enabled: true, subject: 'Got it', body: 'See www.shop.example for more' });
    expect(r.ok).toBe(false);
  });

  it('a site whose form doesn’t pass copies here (contactCopy) sends none, even with the secret set', async () => {
    autoOn();
    const sites = SITES as Record<string, import('@/lib/sites').SiteConfig>;
    sites.testform = { ...sites.testform, contactCopy: false };
    try {
      expect(await fa.maybeAutoReply(db(), 'visitor@example.com', async () => ({ success: true }))).toBe('off');
    } finally {
      sites.testform = { ...sites.testform, contactCopy: true };
    }
  });

  it('the privacy policy says so: the 3-day limit, the fingerprint in the email log, the stop link', async () => {
    const text = await policyText();
    expect(text).toContain('to us. It does not keep a copy itself');
    expect(text).not.toMatch(/This site emails you one short note|short note that it arrived/);
    autoOn();
    const on = await policyText();
    expect(on).toContain('to us. It does not keep a copy itself');
    expect(on).toContain('This site emails you one short note that your message reached us');
    expect(on).toContain('for up to 3 days, and our email log records that fingerprint, not your address');
    expect(on).toContain('“Don’t send me these” link');
    expect(on).toContain('neither has the one kept when you say “Don’t send me these”');
  });

  it('while lhd-contact sends its own note for the form (contactServiceNote), this one can’t go and the policy says theirs does', async () => {
    autoOn();
    sites.testform = { ...sites.testform, contactServiceNote: true };
    try {
      expect(await fa.maybeAutoReply(db(), 'visitor@example.com', async () => ({ success: true }))).toBe('off');
      const text = await policyText();
      expect(text).toContain('to us, and emails you a short note that it arrived. It does not keep a copy itself');
      expect(text).not.toMatch(/This site emails you one short note/);
    } finally {
      sites.testform = { ...sites.testform, contactServiceNote: undefined };
    }
  });

  it('one a day per MAILBOX: +tags anywhere, and dots or googlemail.com on Gmail, are the same person', async () => {
    autoOn();
    await copy(message({ email: 'victim@gmail.com' }));
    for (const email of ['Victim+1@gmail.com', 'v.ictim@gmail.com', 'v.i.c.t.i.m+x@googlemail.com', 'victim@googlemail.com']) await copy(message({ email }));
    expect(mails.map((m) => m.to)).toEqual(['victim@gmail.com']);
    // Elsewhere a dot is part of the name; a +tag is not.
    await copy(message({ email: 'ab@example.com' }));
    await copy(message({ email: 'a.b@example.com' }));
    await copy(message({ email: 'ab+shop@example.com' }));
    expect(mails.map((m) => m.to)).toEqual(['victim@gmail.com', 'ab@example.com', 'a.b@example.com']);
    const { mailboxKey } = await import('@/lib/norm-email');
    expect(mailboxKey(' R.Obin+News@GoogleMail.com ')).toBe('robin@gmail.com');
    expect(mailboxKey('+only@example.com')).toBe('+only@example.com');
  });

  it(`at most ${fa.DAILY_CAP} a day for the whole site, under the hourly cap`, async () => {
    autoOn();
    const now = new Date();
    for (let i = 0; i < fa.DAILY_CAP; i++) exec(`INSERT INTO form_autoreplies (email_hash, at) VALUES ('h${i}', datetime('now', '-${2 + (i % 20)} hours'))`);
    const send = vi.fn(async () => ({ success: true }));
    expect(await fa.maybeAutoReply(db(), 'new@example.com', send, now)).toBe('limited');
    expect(send).not.toHaveBeenCalled();
    exec(`DELETE FROM form_autoreplies WHERE email_hash = 'h0'`);
    expect(await fa.maybeAutoReply(db(), 'new@example.com', send, now)).toBe('sent');
  });

  it('never to an address that bounced or complained (its exact address), and that uses up nothing', async () => {
    autoOn();
    await suppress(db(), 'visitor@example.com', 'bounced');
    await suppress(db(), 'kai@example.com', 'complained');
    await copy(message());
    await copy(message({ email: 'Kai@Example.com' }));
    expect(mails).toEqual([]);
    expect(rows('SELECT * FROM form_autoreplies')).toEqual([]);
    // A bounce is kept for the exact address: a bounced +tag address is skipped, the plain mailbox still gets its note.
    await suppress(db(), 'sam+shop@example.com', 'bounced');
    await copy(message({ email: 'sam+shop@example.com' }));
    expect(mails).toEqual([]);
    await copy(message({ email: 'sam@example.com' }));
    expect(mails.map((m) => m.to)).toEqual(['sam@example.com']);
    mails.length = 0;
    // Leaving the list isn't a bounce: a note about their own message still goes.
    await suppress(db(), 'left@example.com', 'left');
    await copy(message({ email: 'left@example.com' }));
    expect(mails.map((m) => m.to)).toEqual(['left@example.com']);
  });

  it('“Don’t send me these”: opening the link changes nothing; the button stops every variant of the mailbox for good', async () => {
    autoOn();
    await copy(message({ email: 'victim@gmail.com' }));
    const sig = mails[0].text.match(/\/contact\/stop\/([0-9a-f]{96})/)![1];
    expect(mails[0].html).toContain(`/contact/stop/${sig}"`);
    await ContactStopPage({ params: Promise.resolve({ sig }) });
    expect(rows('SELECT * FROM autoreply_optout')).toEqual([]);
    expect((await contactStop(sig, 'https://evil.example')).status).toBe(403);
    expect((await contactStop(sig)).status).toBe(200);
    expect(rows('SELECT * FROM autoreply_optout')).toHaveLength(1);
    expect(JSON.stringify(rows('SELECT * FROM autoreply_optout'))).not.toMatch(/victim/i);
    // Its own key: unrelated to the review opt-out's fingerprint of the same address.
    const { reviewOptoutKey } = await import('@/lib/review-optout');
    const { keyedFingerprint } = await import('@/lib/email-suppression');
    expect(rows<{ email_hash: string }>('SELECT email_hash FROM autoreply_optout')[0].email_hash).not.toBe(await keyedFingerprint((await reviewOptoutKey(SECRET, 'testform'))!, 'victim@gmail.com'));
    const later = new Date(Date.now() + 25 * 3_600_000);
    const send = vi.fn(async () => ({ success: true }));
    for (const email of ['victim@gmail.com', 'V.ictim+2@googlemail.com']) expect(await fa.maybeAutoReply(db(), email, send, later)).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
    expect(rows('SELECT COUNT(*) AS n FROM form_autoreplies')).toEqual([{ n: 1 }]);
    // Someone else still gets theirs.
    expect(await fa.maybeAutoReply(db(), 'kai@example.com', send, later)).toBe('sent');
  });

  it('a stop link can’t be forged, and the review stop links don’t work here', async () => {
    autoOn();
    await copy(message());
    const sig = mails[0].text.match(/\/contact\/stop\/([0-9a-f]{96})/)![1];
    const flipped = sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0');
    const { optoutKeys, stopToken } = await import('@/lib/review-optout');
    const review = await stopToken((await optoutKeys(SECRET, 'testform'))!, 'visitor@example.com');
    for (const bad of [flipped, review, sig.toUpperCase(), sig + '0', 'x'.repeat(96)]) {
      expect((await contactStop(bad)).status, bad).toBe(404);
      await expect(ContactStopPage({ params: Promise.resolve({ sig: bad }) })).rejects.toThrow();
    }
    process.env.AUTH_SECRET = 'short';
    expect((await contactStop(sig)).status).toBe(503);
    expect(rows('SELECT * FROM autoreply_optout')).toEqual([]);
  });

  it('only to one plain address: anything else is stored in Contacts but gets no note', async () => {
    autoOn();
    expect(await fa.maybeAutoReply(db(), "o'brien@example.com", async () => ({ success: true }))).toBe('skipped');
    expect(rows('SELECT * FROM form_autoreplies')).toEqual([]);
    // The copy itself refuses anything that could be a list or a display name.
    for (const email of ['a@example.com,b@example.com', 'a@example.com;b@example.com', 'Name <a@example.com>', '"a"@example.com', 'a(b)@example.com', 'a b@example.com'])
      expect(readCopy(message({ email })), email).toBeNull();
    expect(readCopy(message({ email: "o'brien@example.com" }))).not.toBeNull();
  });

  it('email_log records a fingerprint, never the address (the real transport)', async () => {
    autoOn();
    await copy(message());
    expect(mails[0].logTo).toMatch(/^fp:[0-9a-f]{64}$/);
    expect(mails[0].logTo).toBe(`fp:${rows<{ email_hash: string }>('SELECT email_hash FROM form_autoreplies')[0].email_hash}`);
    const real = await vi.importActual<typeof import('@/lib/email/transport')>('@/lib/email/transport');
    await real.sendEmail({ ...mails[0], kind: 'form_autoreply' } as Parameters<typeof real.sendEmail>[0]);
    const log = rows<{ kind: string; to_email: string }>(`SELECT kind, to_email FROM email_log`);
    expect(log).toEqual([{ kind: 'form_autoreply', to_email: mails[0].logTo }]);
    expect(JSON.stringify(log)).not.toMatch(/visitor/);
  });
});

describe('“Don’t ask me again” covers the Google review asks too', () => {
  const GOOGLE = 'https://g.page/r/TestFormAbc/review';
  const SIG = /\/review\/stop\/([0-9a-f]{96})/;
  beforeEach(async () => {
    sent = [];
    nextId = 1;
    migrate();
    sites.testform.classes = true;
    await rl.saveGoogleReviewLink(db(), GOOGLE);
  });
  afterEach(() => {
    sites.testform.classes = undefined;
  });
  /** A class that ended yesterday, booked by each address. */
  function classFor(...emails: string[]) {
    exec(`INSERT INTO classes (slug, name, kind, seats) VALUES ('wheel', 'Wheel throwing', 'class', 10)`);
    exec(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (1, datetime('now', '-26 hours'), datetime('now', '-1 day'))`);
    for (const [i, e] of emails.entries()) exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (1, 1, 'Pat ${i}', '${e}', 1, 'booked', 'there', 'h${i}')`);
  }
  const contact = (email: string) => exec(`INSERT INTO contact_messages (name, email, message) VALUES ('Robin Vale', '${email}', 'Hello')`);
  const sendLink = (email: string) =>
    linkRoute(new Request('http://localhost/api/admin/contacts/review-link', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ email }) }));
  const sigStop = (sig: string, origin = 'http://localhost') =>
    sigRoute(new Request(`http://localhost/api/review/stop/${sig}`, { method: 'POST', headers: { origin, 'cf-connecting-ip': `198.51.100.${nextId++}` } }), { params: Promise.resolve({ sig }) });
  /** Opts robin out through an order email's own stop link. */
  async function optOutFromOrderEmail() {
    switchOn();
    const id = delivered('robin@example.com', 8);
    await sendReviewRequests(db(), env(), NOW);
    expect((await stop(tokenOf(id))).status).toBe(200);
    sent = [];
  }

  it('after "Don’t ask me again" from an order email, the class ask skips them (claimed, never retried) and others still get it', async () => {
    await optOutFromOrderEmail();
    classFor('  ROBIN@example.com', 'kai@example.com');
    expect(await rl.sendClassReviewRequests(db(), env())).toEqual({ sent: 1, failed: 0, skipped: 1 });
    expect(sent.map((m) => m.to)).toEqual(['kai@example.com']);
    // Robin's booking is claimed, so it is never looked at again, and nothing says it was sent.
    expect(rows(`SELECT review_requested_at IS NOT NULL AS asked FROM bookings ORDER BY id`)).toEqual([{ asked: 1 }, { asked: 1 }]);
    expect(rows(`SELECT to_email FROM email_log WHERE kind = 'review_request_class'`)).toEqual([{ to_email: 'kai@example.com' }]);
    expect(await rl.sendClassReviewRequests(db(), env())).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it('after "Don’t ask me again", "Send a review link" refuses them and says why; someone else still gets it', async () => {
    await optOutFromOrderEmail();
    contact('Robin@Example.com');
    contact('kai@example.com');
    const res = await sendLink('robin@example.com');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/asked not to be asked/);
    expect(mails).toEqual([]);
    expect((await sendLink('kai@example.com')).status).toBe(200);
    expect(mails.map((m) => m.to)).toEqual(['kai@example.com']);
  });

  it('each Google ask carries a signed stop link: opening it changes nothing, the button stops every kind of ask', async () => {
    classFor('robin@example.com');
    await rl.sendClassReviewRequests(db(), env());
    expect(sent).toHaveLength(1);
    const sig = sent[0].text.match(SIG)![1];
    expect(sent[0].html).toContain(`href="https://testform.example/review/stop/${sig}"`);
    // No address in the link.
    expect(sig).not.toMatch(/robin/i);
    await SigPage({ params: Promise.resolve({ sig }) });
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
    expect((await sigStop(sig, 'https://evil.example')).status).toBe(403);
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
    expect((await sigStop(sig)).status).toBe(200);
    expect(rows('SELECT * FROM review_optout')).toHaveLength(1);
    // The same fingerprint the order email checks: a later order isn't asked about, a hand-sent link is refused.
    switchOn();
    delivered('robin@example.com', 8);
    sent = [];
    expect(await sendReviewRequests(db(), env(), NOW)).toEqual({ sent: 0, failed: 0, skipped: 1 });
    contact('robin@example.com');
    expect((await sendLink('robin@example.com')).status).toBe(409);
  });

  it('the hand-sent link carries a stop link that works the same way', async () => {
    contact('robin@example.com');
    expect((await sendLink('robin@example.com')).status).toBe(200);
    const sig = mails[0].text.match(SIG)![1];
    expect(mails[0].text).toContain(`Don't ask me again: http`);
    expect((await sigStop(sig)).status).toBe(200);
    classFor('robin@example.com');
    expect(await rl.sendClassReviewRequests(db(), env())).toEqual({ sent: 0, failed: 0, skipped: 1 });
  });

  it('a stop link can’t be forged or carried to another site', async () => {
    classFor('robin@example.com');
    await rl.sendClassReviewRequests(db(), env());
    const sig = sent[0].text.match(SIG)![1];
    const flipped = sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0');
    expect((await sigStop(flipped)).status).toBe(404);
    // A fingerprint with a MAC made under the opt-out key instead of the stop key.
    const { optoutKeys, stopToken } = await import('@/lib/review-optout');
    const keys = (await optoutKeys(SECRET, 'testform'))!;
    expect(await stopToken(keys, 'robin@example.com')).toBe(sig);
    expect((await sigStop(await stopToken({ opt: keys.opt, stop: keys.opt }, 'robin@example.com'))).status).toBe(404);
    // The same address on another site has another token, which this site refuses.
    const other = (await optoutKeys(SECRET, 'testcandles'))!;
    expect((await sigStop(await stopToken(other, 'robin@example.com'))).status).toBe(404);
    for (const bad of ['', 'x'.repeat(96), sig.toUpperCase(), sig + '0']) expect((await sigStop(bad)).status).toBe(404);
    await expect(SigPage({ params: Promise.resolve({ sig: flipped }) })).rejects.toThrow();
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
  });

  it('like the order email, they skip addresses that bounced or complained', async () => {
    await suppress(db(), 'robin@example.com', 'bounced');
    await suppress(db(), 'kai@example.com', 'complained');
    classFor('Robin@Example.com', 'kai@example.com', 'sam@example.com');
    // The cron reads only the Worker's own secret (env), never another one lying around.
    process.env.AUTH_SECRET = 'another-valid-secret-'.padEnd(48, 'y');
    expect(await rl.sendClassReviewRequests(db(), env())).toEqual({ sent: 1, failed: 0, skipped: 2 });
    process.env.AUTH_SECRET = SECRET;
    expect(sent.map((m) => m.to)).toEqual(['sam@example.com']);
    contact('robin@example.com');
    const res = await sendLink('robin@example.com');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/bounced/);
    expect(mails).toEqual([]);
  });

  it('fails closed without AUTH_SECRET: no class asks (nothing claimed), no hand-sent link, nothing stored', async () => {
    classFor('robin@example.com');
    expect(await rl.sendClassReviewRequests(db(), env({ AUTH_SECRET: 'short' }))).toMatchObject({ sent: 0, reason: expect.stringMatching(/AUTH_SECRET/) });
    expect(await rl.sendClassReviewRequests(db(), env({ AUTH_SECRET: undefined }))).toMatchObject({ sent: 0, reason: expect.stringMatching(/AUTH_SECRET/) });
    expect(sent).toEqual([]);
    expect(rows(`SELECT review_requested_at FROM bookings`)).toEqual([{ review_requested_at: null }]);
    // The stop link still made with the real key, then the secret goes.
    const { optoutKeys, stopToken } = await import('@/lib/review-optout');
    const sig = await stopToken((await optoutKeys(SECRET, 'testform'))!, 'robin@example.com');
    process.env.AUTH_SECRET = 'short';
    contact('robin@example.com');
    expect((await sendLink('robin@example.com')).status).toBe(503);
    expect(mails).toEqual([]);
    expect((await sigStop(sig)).status).toBe(503);
    // Something that isn't a stop token at all is still a plain 404, key or not.
    for (const bad of [sig.toUpperCase(), sig + '0']) {
      expect((await sigStop(bad)).status).toBe(404);
      await expect(SigPage({ params: Promise.resolve({ sig: bad }) })).rejects.toThrow();
    }
    expect(rows('SELECT * FROM review_optout')).toEqual([]);
  });

  it('needs the site’s https address for the stop link', async () => {
    classFor('robin@example.com');
    expect(await rl.sendClassReviewRequests(db(), env({ NEXT_PUBLIC_SITE_URL: 'http://testform.example' }))).toMatchObject({ sent: 0, reason: expect.stringMatching(/NEXT_PUBLIC_SITE_URL/) });
    expect(rows(`SELECT review_requested_at FROM bookings`)).toEqual([{ review_requested_at: null }]);
  });

  it('the privacy policy says the opt-out covers the Google asks', async () => {
    const { loadPrivacyData, PrivacyBody } = await import('@/components/policies/PrivacyBody');
    const { getSitePolicy } = await import('@/lib/privacy-policy');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const text = renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null))).replace(/<[^>]+>/g, '');
    expect(text).toContain('and every Google review email below, has a');
    expect(text).toContain('we never ask you for a review again, in any of these ways');
  });
});

describe('the showcase', () => {
  it('serves none of the new pages or routes', () => {
    for (const p of ['/review/abcdefghijklmnop/stop', '/api/review/abcdefghijklmnop/stop', '/api/admin/service-emails', `/review/stop/${'a'.repeat(96)}`, `/api/review/stop/${'a'.repeat(96)}`, `/contact/stop/${'a'.repeat(96)}`, `/api/contact/stop/${'a'.repeat(96)}`])
      expect(showcaseAllows(p)).toBe(false);
  });
});
