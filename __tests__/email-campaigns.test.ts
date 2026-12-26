// Email campaigns, step 2 (migration 0088, lib/campaign-blocks.ts, lib/campaigns.ts, app/api/admin/email): blocks are
// checked data never HTML, the email escapes everything, drafts, the preview, the locks (enforced by the routes), the
// test send (own address only, 10 a day, counted before sending), and where the routes exist.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';
// The board's records-green answer names the mail domain; the run sends only From that domain. These fake senders
// carry no From of their own, so the run uses the site's emailFrom (orders@lefthanddev.com): green for that domain.
const FROM_DOMAIN = 'lefthanddev.com';

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin', email: 'owner@testdiner.example' } };
const flags = vi.hoisted(() => ({ addons: ['newsletters'] as string[], ready: true, mailReady: undefined as string | undefined }));
const sending = vi.hoisted(() => ({ sender: null as null | { send: (m: unknown) => Promise<{ ok: true } | { ok: false; error: string }> }, sent: [] as Record<string, unknown>[] }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/marketing-todo', async (orig) => ({ ...(await orig<typeof import('@/lib/marketing-todo')>()), ownFlags: async () => ({ addons: flags.addons, boardReportOff: false, mailReady: flags.mailReady ?? FROM_DOMAIN }) }));
// The add-on's for-sale flag (ADD_ON_READY.newsletters, on since 2026-12-13) is switched both ways here to test each lock.
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: flags.ready }; } };
});
vi.mock('@/lib/campaign-sender', async (orig) => ({ ...(await orig<typeof import('@/lib/campaign-sender')>()), campaignSender: () => sending.sender }));

const blocks = await import('@/lib/campaign-blocks');
const camp = await import('@/lib/campaigns');
const listRoute = await import('@/app/api/admin/email/campaigns/route');
const oneRoute = await import('@/app/api/admin/email/campaigns/[id]/route');
const testRoute = await import('@/app/api/admin/email/campaigns/[id]/test/route');
const previewRoute = await import('@/app/api/admin/email/preview/route');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');
const { showcaseAllows } = await import('@/lib/showcase');
const { pauseKind } = await import('@/lib/site-pause');
const { isGatedPath } = await import('@/lib/shop-gate');

const ORIGIN = 'http://localhost:3400';
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];
const GOOD = {
  subject: 'Spring menu',
  preheader: 'New dishes this week',
  blocks: [
    { type: 'heading', text: 'Spring is here' },
    { type: 'text', text: 'Line one\nline two\n\nA new paragraph.' },
    { type: 'photo', src: '/api/images/uploads/spring.jpg', alt: 'A table of food' },
    { type: 'button', label: 'See the menu', href: '/menus' },
    { type: 'product', slug: 'lantern' },
    { type: 'class', slug: 'pasta-night' },
  ],
};

const req = (url: string, method: string, body?: unknown, headers: Record<string, string> = { origin: 'http://localhost' }) => {
  const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  // As a browser sends it: the body's size in Content-Length (lib/body-size.ts refuses a body without one).
  const size: Record<string, string> = text === undefined ? {} : { 'content-length': String(new TextEncoder().encode(text).length) };
  return new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', ...size, ...headers }, body: text });
};
const params = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });

async function unlockAll() {
  flags.addons = ['newsletters'];
  flags.ready = true;
  process.env.AUTH_SECRET = 'test-auth-secret-'.padEnd(48, 'x');
  sending.sender = {
    send: async (m) => {
      sending.sent.push(m as Record<string, unknown>);
      return { ok: true };
    },
  };
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
}

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
  delete process.env.PREVIEW;
  delete process.env.TRIAL;
  session = { user: { id: '1', role: 'admin', email: 'owner@testdiner.example' } };
  flags.addons = [];
  flags.ready = true;
  delete process.env.AUTH_SECRET;
  sending.sender = null;
  sending.sent = [];
  sqlite.exec(`
    INSERT INTO admin_users (id, email, password_hash, salt) VALUES (1, 'Owner@TestDiner.example', 'h', 's'), (2, 'other@testdiner.example', 'h', 's');
    INSERT INTO menus (id, slug, title, status) VALUES (1, 'spring', 'Spring', 'current'), (2, 'next', 'Next', 'draft');
    INSERT INTO products (id, slug, name, price, images, menu_id) VALUES
      (1, 'lantern', 'Lantern <b>', 40, '["/api/images/products/lantern.jpg"]', 1),
      (2, 'hidden', 'Hidden', 9, '[]', 1),
      (3, 'offshelf', 'Offshelf', 9, '[]', 1),
      (4, 'drafted', 'Drafted', 9, '[]', 2),
      (5, 'loose', 'Loose', 9, '[]', NULL);
    UPDATE products SET private_token = 't' WHERE slug = 'hidden';
    UPDATE products SET visible = 0 WHERE slug = 'offshelf';
    INSERT INTO classes (id, slug, name, kind, seats, visible, price_cents, image) VALUES
      (1, 'pasta-night', 'Pasta night', 'class', 8, 1, 3500, 'https://evil.example/x.png'),
      (2, 'secret', 'Secret', 'class', 8, 0, 0, ''),
      (3, 'bygone', 'Bygone', 'class', 8, 1, 0, '');
    INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES
      (1, datetime('now', '+7 days'), datetime('now', '+7 days', '+2 hours')),
      (2, datetime('now', '+7 days'), datetime('now', '+7 days', '+2 hours')),
      (3, datetime('now', '-7 days'), datetime('now', '-7 days', '+2 hours'));
  `);
  await sd.loadSiteDetails(db(), true);
});
afterEach(() => setSiteKey(undefined));

describe('blocks are checked data, never HTML', () => {
  const one = (b: unknown) => blocks.checkBlock(b, ORIGIN);

  it('keeps only known fields of known blocks', () => {
    expect(blocks.checkDraft(GOOD, ORIGIN)).toEqual({ ok: true, value: GOOD });
    expect(one({ type: 'heading', text: 'Hi', html: '<script>', onclick: 'x' })).toEqual({ ok: true, value: { type: 'heading', text: 'Hi' } });
    expect(one({ type: 'html', html: '<b>x</b>' }).ok).toBe(false);
    expect(one({ type: 'raw' }).ok).toBe(false);
    expect(one(null).ok).toBe(false);
  });

  it('links: https or this site only', () => {
    const href = (h: string) => one({ type: 'button', label: 'Go', href: h });
    expect(href('/menus')).toMatchObject({ ok: true });
    expect(href('https://maps.example/x?y=1')).toMatchObject({ ok: true });
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'http://plain.example', '//evil.example', '/\\evil.example', '\\\\evil.example', 'data:text/html,x', 'mailto:a@b.c', ' https://x.example/a b', 'https://user:pw@x.example', 'vbscript:x', '/a\u0000b', '', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://2130706433/', 'https://0x7f.1/', 'https://localhost/x', 'https://10.0.0.1:8443/'])
      expect(href(bad).ok, bad).toBe(false);
  });

  it('photos: the site’s own uploads only', () => {
    const src = (s: string) => one({ type: 'photo', src: s, alt: '' });
    expect(src('/api/images/products/a.jpg').ok).toBe(true);
    for (const bad of ['https://evil.example/a.png', '/api/images/../admin', '/api/images/a/../../admin', '/api/images/a/..', '/api/images/a.jpg?w=1', '/api/images/%2e%2e/x', '//api/images/a', '/api/images//a', '/other/a.png', 'data:image/png;base64,AAAA', '/api/images/a"onerror=x'])
      expect(src(bad).ok, bad).toBe(false);
  });

  it('subject and preview text are one line with no control characters (they become mail headers)', () => {
    const invisible = ['\u0080', '\u0085', '\u009f', '\u200b', '\u200d', '\u200f', '\u202a', '\u202e', '\u2060', '\u2066', '\u2069', '\ufeff', '\t'];
    for (const ch of invisible) {
      const name = ch.charCodeAt(0).toString(16);
      expect(blocks.checkDraft({ ...GOOD, subject: `a${ch}b` }, ORIGIN).ok, `subject ${name}`).toBe(false);
      expect(blocks.checkDraft({ ...GOOD, preheader: `a${ch}b` }, ORIGIN).ok, `preheader ${name}`).toBe(false);
      if (ch !== '\t') expect(blocks.checkBlock({ type: 'text', text: `a${ch}b` }, ORIGIN).ok, `text ${name}`).toBe(false);
    }
    // Ordinary words still pass, accents and emoji included; a text block keeps its line breaks.
    expect(blocks.checkDraft({ ...GOOD, subject: 'Café night — 20% off 🎉' }, ORIGIN).ok).toBe(true);
    expect(blocks.checkBlock({ type: 'text', text: 'one\ntwo' }, ORIGIN).ok).toBe(true);
    for (const bad of ['a\r\nBcc: x@y.z', 'a\nb', 'a\u2028b', 'a\u0007b', 'x'.repeat(blocks.MAX_SUBJECT + 1)]) {
      expect(blocks.checkDraft({ ...GOOD, subject: bad }, ORIGIN).ok, JSON.stringify(bad)).toBe(false);
      expect(blocks.checkDraft({ ...GOOD, preheader: bad }, ORIGIN).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(blocks.checkDraft({ ...GOOD, blocks: Array(blocks.MAX_BLOCKS + 1).fill({ type: 'heading', text: 'x' }) }, ORIGIN).ok).toBe(false);
  });
});

describe('the email made from the blocks', () => {
  const ctx = (over: Partial<import('@/lib/campaign-blocks').RenderContext> = {}) => ({
    origin: ORIGIN,
    siteName: 'Test Beer Garden',
    products: new Map([['lantern', { name: 'Lantern <b>', price: '$40.00', image: '/api/images/products/lantern.jpg', path: '/piece/lantern' }]]),
    classes: new Map([['pasta-night', { name: 'Pasta night', price: '$35.00', image: 'https://evil.example/x.png', path: '/classes/pasta-night' }]]),
    leaveUrl: 'https://testdiner.example/api/newsletter/unsubscribe?token=t',
    ...over,
  });

  it('escapes every value, makes links absolute, and never shows a picture from elsewhere', () => {
    const e = blocks.renderCampaign(
      { subject: 'Hi', preheader: '"><script>x</script>', blocks: [...GOOD.blocks, { type: 'text', text: '<img src=x onerror=alert(1)> & "q"' }, { type: 'heading', text: '</h2><script>' }] },
      ctx()
    );
    // No raw tag from the text: only the escaped words ("onerror" may appear, harmlessly, as escaped text).
    expect(e.html).not.toMatch(/<script|<img src=x|<\/h2><script/i);
    expect(e.html).not.toMatch(/<[^>]*\sonerror=/i);
    expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;');
    expect(e.html).toContain('Lantern &lt;b&gt;');
    expect(e.html).toContain('Line one<br>line two');
    expect(e.html).toContain(`href="${ORIGIN}/menus"`);
    expect(e.html).toContain(`src="${ORIGIN}/api/images/uploads/spring.jpg?w=1200"`);
    expect(e.html).not.toContain('evil.example');
    // Pictures: the photo block and the piece's card. The class card's picture is from elsewhere, so it has none.
    expect(e.html.match(/<img /g)).toHaveLength(2);
    expect(e.html).toContain(`src="${ORIGIN}/api/images/products/lantern.jpg?w=1200"`);
    expect(e.html).toContain('You get this because you joined Test Beer Garden’s email list.');
    expect(e.html).toContain('Leave the list');
    expect(e.text).toContain(`See the menu: ${ORIGIN}/menus`);
  });

  it('re-checks the blocks: one that passed once but not now is left out, never sent', () => {
    const e = blocks.renderCampaign({ subject: 'Hi', preheader: '', blocks: [{ type: 'button', label: 'Go', href: 'javascript:alert(1)' }, { type: 'photo', src: 'https://evil.example/a.png', alt: '' }, { type: 'heading', text: 'Kept' }] }, ctx());
    expect(e.html).not.toMatch(/javascript:|evil\.example/);
    expect(e.html).toContain('Kept');
    expect(blocks.storedBlocks(JSON.stringify([{ type: 'html', html: '<b>' }, { type: 'heading', text: 'ok' }]), ORIGIN)).toEqual([{ type: 'heading', text: 'ok' }]);
    expect(blocks.storedBlocks('not json', ORIGIN)).toEqual([]);
  });

  it('a subject that isn’t one line is never used', () => {
    expect(blocks.renderCampaign({ subject: 'a\r\nBcc: x@y.z', preheader: '', blocks: [] }, ctx()).subject).toBe('Test Beer Garden');
  });
});

describe('drafts', () => {
  it('saves, changes, lists and deletes a draft; refuses bad blocks and changes to a sent one', async () => {
    const made = await listRoute.POST(req('/api/admin/email/campaigns', 'POST', GOOD));
    expect(made.status).toBe(200);
    const id = ((await made.json()) as { data: { id: number } }).data.id;
    expect((await oneRoute.PUT(req(`/api/admin/email/campaigns/${id}`, 'PUT', { ...GOOD, subject: 'Changed' }), params(id))).status).toBe(200);
    const got = (await (await oneRoute.GET(req(`/api/admin/email/campaigns/${id}`, 'GET'), params(id))).json()) as { data: { subject: string; blocks: unknown[] } };
    expect(got.data.subject).toBe('Changed');
    expect(got.data.blocks).toEqual(GOOD.blocks);
    expect((await oneRoute.PUT(req(`/api/admin/email/campaigns/${id}`, 'PUT', { ...GOOD, blocks: [{ type: 'html', html: '<b>' }] }), params(id))).status).toBe(400);
    sqlite.exec(`UPDATE email_campaigns SET status = 'sent' WHERE id = ${id}`);
    expect((await oneRoute.PUT(req(`/api/admin/email/campaigns/${id}`, 'PUT', GOOD), params(id))).status).toBe(409);
    expect((await oneRoute.DELETE(req(`/api/admin/email/campaigns/${id}`, 'DELETE'), params(id))).status).toBe(404);
    sqlite.exec(`UPDATE email_campaigns SET status = 'draft' WHERE id = ${id}`);
    expect((await oneRoute.DELETE(req(`/api/admin/email/campaigns/${id}`, 'DELETE'), params(id))).status).toBe(200);
    expect(q('SELECT 1 FROM email_campaigns')).toEqual([]);
  });

  it('can be written while sending is locked: nothing leaves', async () => {
    expect((await camp.campaignLocks()).length).toBeGreaterThan(0);
    expect((await listRoute.POST(req('/api/admin/email/campaigns', 'POST', GOOD))).status).toBe(200);
    const list = (await (await listRoute.GET()).json()) as { data: { campaigns: unknown[]; locks: { id: string }[] } };
    expect(list.data.campaigns).toHaveLength(1);
    expect(list.data.locks.map((l) => l.id)).toEqual(['addon', 'address', 'sender', 'key']);
  });

  it('a stored block that no longer passes is left out when read back', async () => {
    sqlite.exec(`INSERT INTO email_campaigns (id, subject, blocks_json) VALUES (5, 'x', '[{"type":"button","label":"Go","href":"javascript:alert(1)"},{"type":"heading","text":"ok"}]')`);
    expect((await camp.getCampaign(db(), 5))!.blocks).toEqual([{ type: 'heading', text: 'ok' }]);
  });

  it('refuses a body over the cap, or with no size, before reading it as JSON', async () => {
    const big = JSON.stringify({ ...GOOD, blocks: [{ type: 'text', text: 'x'.repeat(blocks.MAX_BODY_BYTES) }] });
    expect((await listRoute.POST(req('/api/admin/email/campaigns', 'POST', big))).status).toBe(413);
    const noSize = new Request('http://localhost/api/admin/email/campaigns', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(GOOD) });
    expect((await listRoute.POST(noSize)).status).toBe(411);
    // A size that lies: still refused once read.
    expect((await listRoute.POST(req('/api/admin/email/campaigns', 'POST', big, { origin: 'http://localhost', 'content-length': '10' }))).status).toBe(413);
    expect(q('SELECT 1 FROM email_campaigns')).toEqual([]);
  });
});

describe('the preview', () => {
  it('is the email the draft makes, with cards from the storefront (hidden ones left out), stored nowhere', async () => {
    const extra = ['hidden', 'offshelf', 'drafted', 'loose'].map((slug) => ({ type: 'product', slug }));
    const res = await previewRoute.POST(req('/api/admin/email/preview', 'POST', { ...GOOD, blocks: [...GOOD.blocks, ...extra, { type: 'class', slug: 'secret' }, { type: 'class', slug: 'bygone' }] }));
    expect(res.status).toBe(200);
    const { html } = ((await res.json()) as { data: { html: string } }).data;
    expect(html).toContain('Lantern &lt;b&gt;');
    expect(html).toContain('$40.00');
    expect(html).toContain('Pasta night');
    // Only what has a public page: not private, hidden, on a draft menu, on no menu; no hidden or past class.
    for (const name of ['Hidden', 'Offshelf', 'Drafted', 'Loose', 'Secret', 'Bygone']) expect(html, name).not.toContain(name);
    expect(html).not.toContain('evil.example');
    expect(html).toContain('the link works in the real email');
    // Pictures come from the admin page's own address, which the preview frame may load from.
    expect(html).toContain('src="http://localhost/api/images/uploads/spring.jpg?w=1200"');
    expect(q('SELECT 1 FROM email_campaigns')).toEqual([]);
    expect((await previewRoute.POST(req('/api/admin/email/preview', 'POST', { ...GOOD, subject: 'a\nb' }))).status).toBe(400);
  });
});

describe('what the editor offers for cards', () => {
  it('exactly the pieces with a public page and the classes open to book', async () => {
    expect(await camp.cardOptions(db())).toEqual({ products: [{ slug: 'lantern', name: 'Lantern <b>' }], classes: [{ slug: 'pasta-night', name: 'Pasta night' }] });
  });
});

describe('the locks', () => {
  it('each lock on its own stops the test send, in the route', async () => {
    const id = (await camp.saveDraft(db(), null, GOOD) as { id: number }).id;
    const tryIt = async () => testRoute.POST(req(`/api/admin/email/campaigns/${id}/test`, 'POST', {}), params(id));
    await unlockAll();
    expect((await camp.campaignLocks()).map((l) => l.id)).toEqual([]);

    const locked: [string, () => Promise<void> | void, () => Promise<void> | void][] = [
      ['addon', () => void (flags.addons = []), () => void (flags.addons = ['newsletters'])],
      // Records green, but for a domain this site doesn't send From: still locked.
      ['records', () => void (flags.mailReady = 'elsewhere.example'), () => void (flags.mailReady = undefined)],
      // Switched on for the client on an older board, but not for sale: still locked.
      ['addon', () => void (flags.ready = false), () => void (flags.ready = true)],
      // No AUTH_SECRET: nobody who left or bounced could be recognised.
      ['key', () => void delete process.env.AUTH_SECRET, () => unlockAll()],
      ['sender', () => void (sending.sender = null), () => unlockAll()],
      ['preview', () => void (process.env.PREVIEW = 'open'), () => void delete process.env.PREVIEW],
      ['address', async () => {
        sqlite.exec('DELETE FROM site_details');
        await sd.loadSiteDetails(db(), true);
      }, () => unlockAll()],
    ];
    for (const [lock, set, undo] of locked) {
      await set();
      const res = await tryIt();
      expect(res.status, lock).toBe(409);
      const body = (await res.json()) as { error: string; locks?: { id: string }[] };
      expect(body.locks?.map((l) => l.id), lock).toEqual([lock]);
      expect(body.error).toBe(camp.LOCK_LINES[lock as keyof typeof camp.LOCK_LINES]);
      await undo();
    }
    // A trial is a preview too.
    process.env.PREVIEW = 'open';
    process.env.TRIAL = 'live';
    expect((await tryIt()).status).toBe(409);
    delete process.env.PREVIEW;
    delete process.env.TRIAL;
    expect(sending.sent).toEqual([]);
    expect((await tryIt()).status).toBe(200);
  });

  it('publiSH’s own site is locked too, whatever reaches it', async () => {
    await unlockAll();
    setSiteKey('showcase');
    expect((await camp.campaignLocks()).map((l) => l.id)).toContain('showcase');
  });

  it('there is no sender by default (step 2)', async () => {
    const real = await vi.importActual<typeof import('@/lib/campaign-sender')>('@/lib/campaign-sender');
    expect(real.campaignSender()).toBeNull();
  });
});

describe('the test send', () => {
  let id: number;
  beforeEach(async () => {
    await unlockAll();
    id = (await camp.saveDraft(db(), null, GOOD) as { id: number }).id;
  });
  const send = (body: unknown = {}, headers?: Record<string, string>) => testRoute.POST(req(`/api/admin/email/campaigns/${id}/test`, 'POST', body, headers), params(id));

  it('goes only to the signed-in admin’s own address, whatever the body says', async () => {
    const res = await send({ to: 'victim@elsewhere.example', email: 'victim@elsewhere.example' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { sentTo: string } }).data.sentTo).toBe('owner@testdiner.example');
    expect(sending.sent).toHaveLength(1);
    expect(sending.sent[0]).toMatchObject({ to: 'owner@testdiner.example', subject: '[Test] Spring menu' });
    expect(JSON.stringify(sending.sent[0])).not.toContain('victim');
    // The session's id decides, not the session's email.
    session = { user: { id: '2', role: 'admin', email: 'owner@testdiner.example' } };
    await send();
    expect(sending.sent[1]).toMatchObject({ to: 'other@testdiner.example' });
  });

  it('refuses an admin address that isn’t one plain address (it becomes a mail header)', async () => {
    for (const bad of ['a@x.example\r\nBcc: victim@elsewhere.example', 'a@x.example, victim@elsewhere.example', 'Name <a@x.example>', 'a@x.example\u0085', 'no-at-sign']) {
      sqlite.prepare('UPDATE admin_users SET email = ? WHERE id = 1').run(bad);
      expect((await send()).status, JSON.stringify(bad)).toBe(409);
    }
    expect(sending.sent).toEqual([]);
    expect(q("SELECT 1 FROM email_log WHERE kind = 'campaign_test'")).toEqual([]);
  });

  it('mints no leave token and writes no send row', async () => {
    await send();
    expect(q('SELECT 1 FROM email_sends')).toEqual([]);
    expect(q('SELECT 1 FROM email_suppressed')).toEqual([]);
    expect(String(sending.sent[0].html)).toContain('This is a test: the leave link works in the real email.');
    expect(sending.sent[0].headers).toEqual({});
    // No keyed Message-ID (and no envelope of its own): a bounce about a test send can never touch any send row.
    expect(sending.sent[0].messageId).toBeUndefined();
    expect(sending.sent[0]).not.toHaveProperty('envelopeFrom');
  });

  it(`at most ${'TEST_PER_DAY'} a day, counted before sending (a failing sender still uses a slot)`, async () => {
    sending.sender = { send: async () => ({ ok: false, error: 'down' }) };
    for (let i = 0; i < camp.TEST_PER_DAY; i++) expect((await send()).status).toBe(502);
    sending.sender = { send: async () => ({ ok: true }) };
    expect((await send()).status).toBe(429);
    // A day later the slots are free again.
    sqlite.exec(`UPDATE email_log SET created_at = datetime('now', '-25 hours') WHERE kind = 'campaign_test'`);
    expect((await send()).status).toBe(200);
  });

  it('refuses when it can’t count (never sends uncounted)', async () => {
    sqlite.exec('DROP TABLE email_log');
    expect((await send()).status).toBe(503);
    expect(sending.sent).toEqual([]);
  });

  it('needs a subject and something in the email', async () => {
    const empty = (await camp.saveDraft(db(), null, { subject: '', preheader: '', blocks: [] }) as { id: number }).id;
    expect((await testRoute.POST(req(`/api/admin/email/campaigns/${empty}/test`, 'POST', {}), params(empty))).status).toBe(409);
    expect((await testRoute.POST(req(`/api/admin/email/campaigns/999/test`, 'POST', {}), params(999))).status).toBe(404);
  });
});

describe('the sender contract', () => {
  const msg = { to: 'a@x.example', from: { email: 'news@x.example', name: 'Shop' }, subject: 'Hi', html: '<p>x</p>', text: 'x', headers: { 'List-Unsubscribe': '<https://x.example/u>' } };

  it('no header value with CR, LF or another control or invisible character ever reaches a sender', async () => {
    const real = await vi.importActual<typeof import('@/lib/campaign-sender')>('@/lib/campaign-sender');
    const seen: unknown[] = [];
    const s = real.guarded({ send: async (m) => (seen.push(m), { ok: true }) });
    expect(await s.send(msg)).toEqual({ ok: true });
    const bad = [
      { ...msg, to: 'a@x.example\r\nBcc: v@y.example' },
      { ...msg, to: 'a@x.example, v@y.example' },
      { ...msg, from: { ...msg.from, email: 'n@x.example\n' } },
      { ...msg, from: { ...msg.from, name: 'Shop\r\nBcc: v@y.example' } },
      { ...msg, subject: 'Hi\r\nBcc: v@y.example' },
      { ...msg, subject: 'Hi\u202e' },
      { ...msg, headers: { 'List-Unsubscribe': '<x>\r\nBcc: v@y.example' } },
      { ...msg, headers: { 'Bcc:\r\nX': 'v' } },
    ];
    for (const m of bad) expect((await s.send(m)).ok, JSON.stringify(m).slice(0, 80)).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it('the test send goes through it, and a stored subject that isn’t one line is never used', async () => {
    await unlockAll();
    const id = (await camp.saveDraft(db(), null, GOOD) as { id: number }).id;
    sqlite.exec(`UPDATE email_campaigns SET subject = 'Hi' || char(13) || char(10) || 'Bcc: v@y.example' WHERE id = ${id}`);
    expect((await testRoute.POST(req(`/api/admin/email/campaigns/${id}/test`, 'POST', {}), params(id))).status).toBe(200);
    expect(sending.sent[0].subject).toBe(`[Test] ${(await import('@/lib/site')).site().name}`);
  });
});

describe('who can use it, and where it exists', () => {
  it('admins only; writes are same-origin only', async () => {
    for (const who of [null, { user: { id: '9', role: 'customer' } }]) {
      session = who;
      expect((await listRoute.GET()).status, JSON.stringify(who)).toBe(401);
      expect((await listRoute.POST(req('/api/admin/email/campaigns', 'POST', GOOD))).status).toBe(401);
      expect((await oneRoute.GET(req('/api/admin/email/campaigns/1', 'GET'), params(1))).status).toBe(401);
      expect((await oneRoute.PUT(req('/api/admin/email/campaigns/1', 'PUT', GOOD), params(1))).status).toBe(401);
      expect((await oneRoute.DELETE(req('/api/admin/email/campaigns/1', 'DELETE'), params(1))).status).toBe(401);
      expect((await testRoute.POST(req('/api/admin/email/campaigns/1/test', 'POST', {}), params(1))).status).toBe(401);
      expect((await previewRoute.POST(req('/api/admin/email/preview', 'POST', GOOD))).status).toBe(401);
    }
    session = { user: { id: '1', role: 'admin' } };
    const foreign = { origin: 'https://evil.example' };
    expect((await listRoute.POST(req('/api/admin/email/campaigns', 'POST', GOOD, foreign))).status).toBe(403);
    expect((await oneRoute.PUT(req('/api/admin/email/campaigns/1', 'PUT', GOOD, foreign), params(1))).status).toBe(403);
    expect((await oneRoute.DELETE(req('/api/admin/email/campaigns/1', 'DELETE', undefined, foreign), params(1))).status).toBe(403);
    expect((await testRoute.POST(req('/api/admin/email/campaigns/1/test', 'POST', {}, foreign), params(1))).status).toBe(403);
    expect((await previewRoute.POST(req('/api/admin/email/preview', 'POST', GOOD, foreign))).status).toBe(403);
  });

  it('not on publiSH’s own site: its Worker redirects the paths, and the routes answer 404 there too', async () => {
    for (const p of ['/admin/email', '/api/admin/email/campaigns', '/api/admin/email/campaigns/1', '/api/admin/email/campaigns/1/test', '/api/admin/email/preview'])
      expect(showcaseAllows(p), p).toBe(false);
    setSiteKey('showcase');
    expect((await listRoute.GET()).status).toBe(404);
    expect((await listRoute.POST(req('/api/admin/email/campaigns', 'POST', GOOD))).status).toBe(404);
    expect((await testRoute.POST(req('/api/admin/email/campaigns/1/test', 'POST', {}), params(1))).status).toBe(404);
    expect((await previewRoute.POST(req('/api/admin/email/preview', 'POST', GOOD))).status).toBe(404);
    expect((await oneRoute.GET(req('/api/admin/email/campaigns/1', 'GET'), params(1))).status).toBe(404);
  });

  it('open while a site is paused or offline (the owner keeps their admin), like the rest of /admin', () => {
    for (const p of ['/admin/email', '/api/admin/email/campaigns']) {
      expect(pauseKind({ BILLING: 'live' }, p), p).toBeNull();
      expect(isGatedPath(p), p).toBe(false);
    }
  });
});

describe('the list’s numbers', () => {
  it('on the list, joined and left this month', async () => {
    sqlite.exec(`
      INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES ('a@x.example', '2026-12-03 10:00:00'), ('b@x.example', '2026-11-20 10:00:00');
      INSERT INTO newsletter_subscribers (email) VALUES ('pending@x.example');
      INSERT INTO email_suppressed (email_hash, reason, at) VALUES ('h1', 'left', '2026-12-05 10:00:00'), ('h2', 'removed', '2026-12-06 10:00:00'), ('h3', 'bounced', '2026-12-06 10:00:00'), ('h4', 'left', '2026-11-30 23:59:59');
    `);
    expect(await camp.listNumbers(db(), new Date('2026-12-11T12:00:00Z'))).toEqual({ onList: 2, joinedThisMonth: 1, leftThisMonth: 2 });
  });
});
