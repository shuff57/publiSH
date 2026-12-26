// Marketing plan, Phase 0, part 2: wider review requests. The client's Google review link is offered next to
// the Guest Book, sent the day after a class, and sent from a person in Contacts. The same request to
// everyone: nothing asks how it went first (no review gating, Google policy and FTC 16 CFR 465), and nothing
// is offered for a review.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); }, useRouter: () => ({ refresh: () => {} }) }));

const rl = await import('@/lib/review-links');
const { cleanProfile, getProfile, saveProfile } = await import('@/lib/site-profile');
const { reviewRequest, googleReviewRequest } = await import('@/lib/email/templates/guest-book');
const { sendReviewRequests } = await import('@/lib/review-requests');
const { starterDraft } = await import('@/lib/service-emails');
const { getPerson } = await import('@/lib/contacts');
const { setSiteKey, site } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const { default: ReviewPage } = await import('@/app/review/[token]/page');
const linkRoute = await import('@/app/api/admin/review-link/route');
const contactRoute = await import('@/app/api/admin/contacts/review-link/route');
const first = SITES['4u3d'] as { classes?: boolean };

const db = () => d1(sqlite);
const GOOGLE = 'https://g.page/r/CornerShopAbc/review';
const STOP = 'https://s.example/review/stop/' + 'a'.repeat(96);
const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
/** A request with its personal stop link taken out, so two can be compared. */
const noStop = (c: { subject: string; text: string; html: string }) => ({ subject: c.subject, text: c.text.replace(/\/review\/stop\/[0-9a-f]{96}/g, '/STOP'), html: c.html.replace(/\/review\/stop\/[0-9a-f]{96}/g, '/STOP') });
const req = (url: string, method: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  process.env.AUTH_SECRET = SECRET;
  setSiteKey('4u3d');
  first.classes = true;
});
afterEach(() => {
  delete process.env.AUTH_SECRET;
  first.classes = undefined;
  setSiteKey(undefined);
});

const rows = (sql: string) => sqlite.prepare(sql).all();
const setLink = (url = GOOGLE) => rl.saveGoogleReviewLink(db(), url);
/** Everything a request says, with the person's name taken out, so two requests can be compared. */
const same = (c: { subject: string; text: string; html: string }, name: string) => JSON.stringify(c).split(name).join('NAME');

describe('the Google review link', () => {
  it('accepts only Google’s own review addresses, over https', () => {
    expect(rl.normalizeGoogleReview('https://g.page/r/CornerShopAbc/review')).toBe('https://g.page/r/CornerShopAbc/review');
    expect(rl.normalizeGoogleReview('search.google.com/local/writereview?placeid=ChIJ123')).toBe('https://search.google.com/local/writereview?placeid=ChIJ123');
    expect(rl.normalizeGoogleReview('https://maps.app.goo.gl/AbC123')).toBe('https://maps.app.goo.gl/AbC123');
    expect(rl.normalizeGoogleReview('')).toBe('');
    for (const bad of ['http://g.page/r/x/review', 'https://g.page.evil.example/r/x', 'https://evil.example/review', 'https://www.google.com/accounts', 'javascript:alert(1)', 'https://user:pw@g.page/r/x', 'https://g.page/']) {
      expect(rl.normalizeGoogleReview(bad), bad).toBeNull();
    }
  });

  it('is kept with the Get started answers: saving it keeps the other answers, and saving the answers keeps it', async () => {
    await saveProfile(db(), cleanProfile({ name: 'Corner', instagram: '@corner' }, () => true));
    await setLink();
    let p = (await getProfile(db(), () => true)).profile;
    expect(p).toMatchObject({ name: 'Corner', instagram: '@corner', googleReview: GOOGLE });
    await saveProfile(db(), cleanProfile({ ...p, name: 'Corner Shop' }, () => true));
    p = (await getProfile(db(), () => true)).profile;
    expect(p.googleReview).toBe(GOOGLE);
    expect(await rl.getGoogleReviewLink(db())).toBe(GOOGLE);
  });

  it('a half-typed or wrong answer is never used', async () => {
    await saveProfile(db(), cleanProfile({ googleReview: 'https://evil.example/r' }, () => true));
    expect(await rl.getGoogleReviewLink(db())).toBeNull();
  });

  it('Reviews saves it through an admin route that refuses anything else', async () => {
    expect((await linkRoute.PUT(req('/api/admin/review-link', 'PUT', { url: 'https://evil.example/x' }))).status).toBe(400);
    expect((await linkRoute.PUT(req('/api/admin/review-link', 'PUT', { url: GOOGLE }))).status).toBe(200);
    expect(((await (await linkRoute.GET()).json()) as { data: { url: string } }).data.url).toBe(GOOGLE);
  });
});

describe('no review gating: the same request to everyone, nothing in return', () => {
  it('the Google request asks nothing first, has no stars or rating step, and offers nothing', () => {
    for (const what of ['Wheel throwing', null]) {
      const a = googleReviewRequest({ firstName: 'Avery', what, reviewUrl: GOOGLE, stopUrl: STOP });
      const b = googleReviewRequest({ firstName: 'Sam', what, reviewUrl: GOOGLE, stopUrl: STOP });
      expect(same(a, 'Avery')).toBe(same(b, 'Sam'));
      expect(a.text).toContain(GOOGLE);
      expect(a.html).toContain(`href="${GOOGLE}"`);
      const all = `${a.subject}\n${a.text}\n${a.html}`;
      expect(all).not.toMatch(/★|☆|rate (us|your)|how many stars|happy with|satisf|enjoy(ed)? it\?/i);
      expect(all).not.toMatch(/discount|coupon|code|% off|free gift|reward|entered? (in|into) a draw/i);
      // It goes straight to Google: no link to a page of this site that asks something first (the footer's
      // plain link to the home page and "Don't ask me again" are the only other ones).
      const home = new URL(site().legal.siteUrl).origin;
      expect([...a.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).filter((h) => h !== GOOGLE && h !== STOP && !h.startsWith('mailto:') && h.replace(/\/$/, '') !== home)).toEqual([]);
      expect(a.text).toContain(`Don't ask me again: ${STOP}`);
    }
  });

  it('the order email offers the Google link to every buyer in the same words', () => {
    const words = starterDraft('review_request', 'Test Candle Co');
    const base = { orderId: 7, reviewUrl: 'https://s.example/review/t1', stopUrl: 'https://s.example/review/t1/stop', words };
    const a = reviewRequest({ ...base, firstName: 'Avery', googleUrl: GOOGLE });
    const b = reviewRequest({ ...base, firstName: 'Sam', googleUrl: GOOGLE });
    expect(same(a, 'Avery')).toBe(same(b, 'Sam'));
    expect(a.text).toContain(GOOGLE);
    expect(reviewRequest({ ...base, firstName: 'A' }).text).not.toContain('Google');
  });

  async function deliveredOrder(rating: number | null) {
    sqlite.exec(`INSERT INTO customers (email, name) VALUES ('buyer${rating}@example.com', 'Buyer ${rating}')`);
    const cid = (rows('SELECT max(id) AS id FROM customers')[0] as { id: number }).id;
    sqlite.exec(
      `INSERT INTO orders (customer_id, status, total_amount, delivered_at, review_token) VALUES (${cid}, 'delivered', 20, datetime('now', '-3 days'), 'tok-${rating ?? 'none'}-aaaaaaaaaaaaaaaa')`
    );
    const oid = (rows('SELECT max(id) AS id FROM orders')[0] as { id: number }).id;
    if (rating) sqlite.exec(`INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name) VALUES (${oid}, ${cid}, ${rating}, 'x', 'B.')`);
    return `tok-${rating ?? 'none'}-aaaaaaaaaaaaaaaa`;
  }

  it('the review page shows the Google link before a review and after one, whatever the stars', async () => {
    await setLink();
    const page = async (token: string) => renderToStaticMarkup((await ReviewPage({ params: Promise.resolve({ token }) })) as ReactElement);
    const pages = [await page(await deliveredOrder(null)), await page(await deliveredOrder(1)), await page(await deliveredOrder(5))];
    for (const html of pages) expect(html).toContain(`href="${GOOGLE}"`);
    // The client-side form never decides anything about Google (so it can't after a rating either).
    expect(readFileSync('app/review/[token]/ReviewForm.tsx', 'utf8')).not.toMatch(/google/i);
  });

  it('the daily order emails carry the link to every buyer', async () => {
    await setLink();
    for (const n of [1, 2]) {
      sqlite.exec(`INSERT INTO customers (email, name) VALUES ('o${n}@example.com', 'Person ${n}')`);
      sqlite.exec(`INSERT INTO orders (customer_id, status, total_amount, delivered_at) VALUES (${n}, 'delivered', 20, datetime('now', '-8 days'))`);
    }
    const sent: { to: string; text: string }[] = [];
    sqlite.exec(`INSERT INTO service_emails (kind, enabled, enabled_at, days) VALUES ('review_request', 1, '2000-01-01 00:00:00', 7)`);
    const r = await sendReviewRequests(db(), { EMAIL: { send: async (m: { to: string; text: string }) => void sent.push(m) }, NEXT_PUBLIC_SITE_URL: 'https://s.example', AUTH_SECRET: 'test-auth-secret-'.padEnd(48, 'x') });
    expect(r.sent).toBe(2);
    for (const m of sent) expect(m.text).toContain(GOOGLE);
  });
});

describe('the day after a class', () => {
  async function classWith(bookings: { email: string; status?: string; endedAgo: string }[]) {
    sqlite.exec(`INSERT INTO classes (slug, name, kind, seats) VALUES ('wheel', 'Wheel throwing', 'class', 10)`);
    for (const [i, b] of bookings.entries()) {
      sqlite.exec(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (1, datetime('now', '${b.endedAgo}', '-2 hours'), datetime('now', '${b.endedAgo}'))`);
      sqlite.exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (1, ${i + 1}, 'Pat ${i}', '${b.email}', 1, '${b.status ?? 'booked'}', 'there', 'h${i}')`);
    }
  }
  const mail = () => {
    const sent: { to: string; subject: string; text: string; html: string }[] = [];
    return { sent, env: { EMAIL: { send: async (m: { to: string; subject: string; text: string; html: string }) => void sent.push(m) }, NEXT_PUBLIC_SITE_URL: 'https://s.example', AUTH_SECRET: SECRET } };
  };

  it('asks everyone who came, once, from 12 hours to 7 days after it ended', async () => {
    await setLink();
    await classWith([
      { email: 'yesterday@example.com', endedAgo: '-1 day' },
      { email: 'also@example.com', endedAgo: '-20 hours' },
      { email: 'cancelled@example.com', status: 'cancelled', endedAgo: '-1 day' },
      { email: 'just-ended@example.com', endedAgo: '-2 hours' },
      { email: 'long-ago@example.com', endedAgo: '-10 days' },
      { email: 'future@example.com', endedAgo: '+2 days' },
    ]);
    const { sent, env } = mail();
    expect(await rl.sendClassReviewRequests(db(), env)).toEqual({ sent: 2, failed: 0, skipped: 0 });
    expect(sent.map((m) => m.to).sort()).toEqual(['also@example.com', 'yesterday@example.com']);
    // Word for word the same request to each of them (but for each one's own "Don't ask me again" link).
    expect(noStop(sent[0])).toEqual(noStop(sent[1]));
    expect(sent[0].text).not.toBe(sent[1].text);
    expect(sent[0].subject).toBe('How was Wheel throwing?');
    // Asked once: a second run sends nothing.
    expect(await rl.sendClassReviewRequests(db(), env)).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(rows("SELECT COUNT(*) AS n FROM email_log WHERE kind = 'review_request_class' AND success = 1")).toEqual([{ n: 2 }]);
  });

  it('sends nothing without a Google review link, or on a site without classes', async () => {
    await classWith([{ email: 'yesterday@example.com', endedAgo: '-1 day' }]);
    const { sent, env } = mail();
    expect(await rl.sendClassReviewRequests(db(), env)).toEqual({ sent: 0, failed: 0, skipped: 0, reason: 'no Google review link' });
    first.classes = undefined;
    await setLink();
    expect(await rl.sendClassReviewRequests(db(), env)).toMatchObject({ sent: 0, reason: 'classes off' });
    expect(sent).toEqual([]);
  });
});

describe('“Send a review link” in Contacts', () => {
  const contact = (email: string) => sqlite.exec(`INSERT INTO contact_messages (name, email, message) VALUES ('Robin Vale', '${email}', 'Hello')`);

  it('needs the Google link, sends to someone in Contacts, and only once a month', async () => {
    contact('robin@example.com');
    let res = await contactRoute.POST(req('/api/admin/contacts/review-link', 'POST', { email: 'robin@example.com' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/Google review link/);
    await setLink();
    res = await contactRoute.POST(req('/api/admin/contacts/review-link', 'POST', { email: 'robin@example.com' }));
    expect(res.status).toBe(200);
    expect(rows("SELECT kind, to_email, success FROM email_log WHERE kind = 'review_link'")).toEqual([{ kind: 'review_link', to_email: 'robin@example.com', success: 1 }]);
    res = await contactRoute.POST(req('/api/admin/contacts/review-link', 'POST', { email: 'Robin@Example.com' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/30 days/);
    // Shown on their history.
    expect((await getPerson(db(), 'robin@example.com'))!.timeline.some((t) => t.kind === 'reviewAsked')).toBe(true);
  });

  it('refuses someone who is not in Contacts, and anyone who is not an admin', async () => {
    await setLink();
    expect((await contactRoute.POST(req('/api/admin/contacts/review-link', 'POST', { email: 'stranger@example.com' }))).status).toBe(404);
    session = null;
    expect((await contactRoute.POST(req('/api/admin/contacts/review-link', 'POST', { email: 'robin@example.com' }))).status).toBe(401);
  });

  it('the email it sends is the same Google request everyone gets', async () => {
    contact('robin@example.com');
    await setLink();
    const got: { subject: string; text: string; html: string }[] = [];
    expect(await rl.sendReviewLink(db(), async (c) => (got.push(c), null), 'robin@example.com', 'Robin Vale', 'https://s.example')).toEqual({ ok: true });
    expect(same(noStop(got[0]), 'Robin')).toBe(same(noStop(googleReviewRequest({ firstName: 'Sam', what: null, reviewUrl: GOOGLE, stopUrl: STOP })), 'Sam'));
  });
});
