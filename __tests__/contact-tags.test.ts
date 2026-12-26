// Customer tools 2 (migration 0103): tags and ready-made groups in Admin → Contacts, and a campaign's audience.
// - The groups (first-time, repeat, no order in 90 days, class-goers) are one SQL definition each (lib/contact-groups.ts),
//   used by Contacts' filter and the campaign run alike.
// - A campaign to a group or a tag reaches ONLY confirmed email-list members in it; an audience that doesn't resolve
//   (a deleted tag, an unknown key) never starts, and never falls back to the whole list.
// - Tag writes: admin + sign-in origin, small bodies, at most 50 tags, one person at a time only if they're in Contacts;
//   "Tag everyone shown" works the list out again on the server and refuses more than 500.
// Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

const FROM_DOMAIN = 'lefthanddev.com';
const openShare = (now: Date) => ({ mailCap: 200, mailHourFor: now.toISOString().slice(0, 13), mailDay: 100000, mailDayFor: now.toISOString().slice(0, 10) });

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, ADD_ON_READY: { ...real.ADD_ON_READY, newsletters: true } };
});

const groups = await import('@/lib/contact-groups');
const tags = await import('@/lib/contact-tags');
const { listPeople } = await import('@/lib/contacts');
const run = await import('@/lib/campaign-run');
const camp = await import('@/lib/campaigns');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { purgeExpiredData } = await import('@/lib/retention');
const { showcaseAllows } = await import('@/lib/showcase');
const tagsRoute = await import('@/app/api/admin/contacts/tags/route');
const tagIdRoute = await import('@/app/api/admin/contacts/tags/[id]/route');
const peopleRoute = await import('@/app/api/admin/contacts/tags/people/route');
const bulkRoute = await import('@/app/api/admin/contacts/tags/bulk/route');
const audienceRoute = await import('@/app/api/admin/email/audience/route');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const ORIGIN = 'https://testclub.example';
const db = () => d1(sqlite);
const q = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];
const NOW = new Date('2027-01-02T17:30:00Z');
const daysAgo = (n: number, from = NOW) => new Date(from.getTime() - n * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
const GOOD = { subject: 'Spring news', preheader: '', blocks: [{ type: 'heading', text: 'Hello' }, { type: 'text', text: 'Fields are green.' }] };

type Sent = { to: string };
let sent: Sent[];
const okSender = { send: async (m: unknown) => (sent.push(m as Sent), { ok: true as const }) };
const env = () => ({ DB: db(), AUTH_SECRET: SECRET, NEXT_PUBLIC_SITE_URL: ORIGIN });
const deps = (now = NOW) => ({ sender: okSender, now, flags: async (n: Date) => ({ addons: ['newsletters' as const], boardReportOff: false, ...openShare(n), mailReady: FROM_DOMAIN }) });

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
  process.env.AUTH_SECRET = SECRET;
  session = { user: { id: '1', role: 'admin' } };
  sent = [];
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
});

/** A customer with paid (or other) orders made `ages` days before NOW. */
function buyer(email: string, ages: number[], status = 'delivered') {
  sqlite.prepare('INSERT INTO customers (email, name) VALUES (?, ?)').run(email, 'Pat');
  const id = Number((q<{ id: number }>('SELECT max(id) AS id FROM customers')[0]).id);
  for (const a of ages) sqlite.prepare('INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (?, ?, 20, ?)').run(id, status, daysAgo(a));
  return id;
}
function booking(email: string, status: string) {
  if (!q('SELECT 1 FROM classes').length) sqlite.exec(`INSERT INTO classes (slug, name, kind, seats) VALUES ('wheel', 'Wheel throwing', 'class', 10)`);
  sqlite.prepare(`INSERT INTO bookings (class_id, name, email, seats, status, pay, token_hash) VALUES (1, 'Pat', ?, 1, ?, 'there', ?)`).run(email, status, `h-${email}`);
}
const subscribe = (...emails: string[]) => {
  for (const e of emails) sqlite.prepare(`INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, '2026-01-01 00:00:00')`).run(e);
};
/** A campaign due just before NOW, for `audience`. */
function due(audience: string | null, over: Record<string, string> = {}) {
  const id = Number(q<{ id: number }>(`INSERT INTO email_campaigns (subject, preheader, blocks_json, status, send_at, audience) VALUES ('Spring news', '', '${JSON.stringify(GOOD.blocks)}', 'scheduled', '2027-01-02 17:00:00', ${audience === null ? 'NULL' : `'${audience}'`}) RETURNING id`)[0].id);
  for (const [k, v] of Object.entries(over)) sqlite.prepare(`UPDATE email_campaigns SET ${k} = ? WHERE id = ?`).run(v, id);
  return id;
}
const to = () => sent.map((m) => m.to).sort();
const req = (url: string, method: string, body?: unknown, over: Record<string, string> = {}) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost', ...(text !== undefined ? { 'content-length': String(new TextEncoder().encode(text).length) } : {}), ...over }, body: text });
};
const json = async (r: Response) => (await r.json()) as { success: boolean; data?: Record<string, unknown>; error?: string };
const contact = (email: string) => sqlite.prepare(`INSERT INTO contact_messages (name, email, message) VALUES ('Robin', ?, 'Hello')`).run(email);
const newTag = async (name: string) => ((await tags.findOrCreateTag(db(), name)) as { id: number }).id;

describe('the ready-made groups', () => {
  beforeEach(() => {
    buyer('one@example.com', [10]);
    buyer('two@example.com', [10, 20]);
    buyer('refund@example.com', [10]);
    sqlite.exec(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES ((SELECT id FROM customers WHERE email = 'refund@example.com'), 'refunded', 20, '${daysAgo(5)}')`);
    buyer('pending@example.com', [3], 'pending_payment');
    buyer('old89@example.com', [89]);
    buyer('old91@example.com', [91, 200]);
    buyer('deleted-9@deleted.invalid', [200]);
    buyer(' Mixed@Example.com ', [100]);
    booking('class@example.com', 'booked');
    booking('cancelled@example.com', 'cancelled');
    booking('unpaid@example.com', 'pending_payment');
  });
  const set = async (k: import('@/lib/contact-groups').GroupKey) => [...(await groups.fragmentEmails(db(), groups.groupFragment(k, NOW)))].sort();

  it('first-time and repeat count paid orders only, by normalized address', async () => {
    expect(await set('first')).toEqual(['mixed@example.com', 'old89@example.com', 'one@example.com', 'refund@example.com']);
    expect(await set('repeat')).toEqual(['old91@example.com', 'two@example.com']);
  });

  it('no order in 90 days: the latest paid order older than 90 days (89 is not, 91 is)', async () => {
    expect(await set('lapsed')).toEqual(['mixed@example.com', 'old91@example.com']);
  });

  it('class-goers: a booking that went through (not cancelled, not unpaid, not scrubbed)', async () => {
    sqlite.exec(`UPDATE bookings SET scrubbed_at = datetime('now') WHERE email = 'class@example.com'`);
    booking('kept@example.com', 'booked');
    expect(await set('classes')).toEqual(['kept@example.com']);
  });

  it('Contacts filters by exactly the same sets', async () => {
    for (const k of groups.GROUPS) {
      const listed = (await listPeople(db(), { group: k, now: NOW })).map((p) => p.email).sort();
      expect(listed, k).toEqual(await set(k));
    }
  });

  it('the groups a site offers: buyers where it sells, class-goers where it runs classes', () => {
    setSiteKey('testclub'); // no shop, no classes
    expect(tags.offeredGroups()).toEqual([]);
    setSiteKey('testcandles'); // a shop with classes
    expect(tags.offeredGroups()).toEqual(['first', 'repeat', 'lapsed', 'classes']);
  });
});

describe('a campaign to part of the list', () => {
  beforeEach(() => {
    buyer('two@example.com', [10, 20]);
    buyer('alsorepeat@example.com', [10, 20]);
    buyer('one@example.com', [10]);
    buyer('unconfirmed@example.com', [10, 20]);
    subscribe('two@example.com', 'one@example.com', 'listonly@example.com');
    sqlite.exec(`INSERT INTO newsletter_subscribers (email) VALUES ('unconfirmed@example.com')`);
  });

  it('a group reaches only confirmed list members in it', async () => {
    due('group:repeat');
    await run.runCampaigns(env(), deps());
    // alsorepeat isn't on the list; unconfirmed never confirmed; one and listonly aren't repeat buyers.
    expect(to()).toEqual(['two@example.com']);
  });

  it('a tag likewise: a tagged person who isn’t on the list is never emailed', async () => {
    const vip = await newTag('VIP');
    await tags.tagMany(db(), vip, ['two@example.com', 'alsorepeat@example.com', 'unconfirmed@example.com']);
    due(`tag:${vip}`);
    await run.runCampaigns(env(), deps());
    expect(to()).toEqual(['two@example.com']);
    expect(q('SELECT email FROM email_sends')).toEqual([{ email: 'two@example.com' }]);
  });

  it('no audience is the whole list, as before', async () => {
    due(null);
    await run.runCampaigns(env(), deps());
    expect(to()).toEqual(['listonly@example.com', 'one@example.com', 'two@example.com']);
  });

  it('an audience that doesn’t resolve never starts: back to a draft with a plain line, nobody emailed', async () => {
    for (const [i, bad] of ['tag:999', 'group:nope', 'everyone', ''].entries()) {
      sqlite.exec('DELETE FROM email_campaigns');
      const id = due(bad);
      // Each in its own hour: only an hour's first run starts what is due.
      await run.runCampaigns(env(), deps(new Date(NOW.getTime() + i * 3_600_000)));
      expect(sent, bad).toEqual([]);
      expect(q(`SELECT status, fail_note FROM email_campaigns WHERE id = ${id}`)).toEqual([{ status: 'draft', fail_note: run.AUDIENCE_GONE_NOTE }]);
    }
  });

  it('a deleted tag’s id is never used again (AUTOINCREMENT): its email can’t reach a new tag’s people', async () => {
    const keep = await newTag('Keep');
    const gone = await newTag('Gone');
    await tags.deleteTag(db(), gone);
    const fresh = await newTag('Fresh');
    expect(fresh).toBeGreaterThan(gone);
    await tags.tagMany(db(), fresh, ['two@example.com']);
    due(`tag:${gone}`);
    await run.runCampaigns(env(), deps());
    expect(sent).toEqual([]);
    expect(keep).toBeLessThan(gone);
  });

  it('deleting a tag calls back a scheduled email for it (never the whole list)', async () => {
    const vip = await newTag('VIP');
    const id = due(`tag:${vip}`);
    expect(await tags.deleteTag(db(), vip)).toBe(true);
    expect(q(`SELECT status, audience, fail_note FROM email_campaigns WHERE id = ${id}`)).toEqual([{ status: 'draft', audience: `tag:${vip}`, fail_note: tags.TAG_GONE_NOTE }]);
    // The draft can't be scheduled again until another audience is chosen.
    expect(await camp.scheduleCampaign(db(), id, { when: 'now' })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/tag this email was for was deleted/) });
  });

  it('each occurrence of a repeating email keeps its audience, worked out when it starts', async () => {
    const vip = await newTag('VIP');
    await tags.tagMany(db(), vip, ['one@example.com']);
    const tpl = due(`tag:${vip}`, { repeat: 'week', local_at: '2027-01-02T09:00' });
    await run.runCampaigns(env(), deps());
    expect(q(`SELECT audience FROM email_campaigns WHERE parent_id = ${tpl}`)).toEqual([{ audience: `tag:${vip}` }]);
    expect(to()).toEqual(['one@example.com']);
    // A week later the tag has someone else too: the next occurrence reaches them as well.
    await tags.tagMany(db(), vip, ['listonly@example.com']);
    sent = [];
    await run.runCampaigns(env(), deps(new Date('2027-01-09T17:30:00Z')));
    expect(to()).toEqual(['listonly@example.com', 'one@example.com']);
  });

  it('a run for a group with nobody on the list in it ends with a plain line', async () => {
    const empty = await newTag('Empty');
    const id = due(`tag:${empty}`);
    await run.runCampaigns(env(), deps());
    expect(q(`SELECT status, fail_note FROM email_campaigns WHERE id = ${id}`)).toEqual([{ status: 'sent', fail_note: run.NOBODY_NOTE }]);
    // A whole-list run that finds nobody isn't given that line.
    sqlite.exec('DELETE FROM newsletter_subscribers; DELETE FROM email_campaigns;');
    const all = due(null);
    await run.runCampaigns(env(), deps(new Date(NOW.getTime() + 3_600_000)));
    expect(q(`SELECT status, fail_note FROM email_campaigns WHERE id = ${all}`)).toEqual([{ status: 'sent', fail_note: null }]);
  });

  it('saving: a group, an existing tag or nothing; anything else refused; an automatic email never has one', async () => {
    setSiteKey('testcandles'); // a shop with classes: every group is offered
    const vip = await newTag('VIP');
    const r = await camp.saveDraft(db(), null, { ...GOOD, audience: `tag:${vip}` });
    expect(r.ok).toBe(true);
    const id = (r as { id: number }).id;
    expect((await camp.getCampaign(db(), id))!.audience).toBe(`tag:${vip}`);
    expect(await camp.saveDraft(db(), id, { ...GOOD, audience: 'group:repeat' })).toMatchObject({ ok: true });
    expect(await camp.saveDraft(db(), id, { ...GOOD, audience: 'tag:999' })).toMatchObject({ ok: false, status: 400 });
    expect(await camp.saveDraft(db(), id, { ...GOOD, audience: 'everyone' })).toMatchObject({ ok: false, status: 400 });
    expect(await camp.saveDraft(db(), id, { ...GOOD, audience: 7 })).toMatchObject({ ok: false, status: 400 });
    expect(await camp.saveDraft(db(), id, GOOD)).toMatchObject({ ok: true });
    expect((await camp.getCampaign(db(), id))!.audience).toBeNull();
    await camp.ensureAutomatics(db());
    const welcome = q<{ id: number }>(`SELECT id FROM email_campaigns WHERE kind = 'welcome'`)[0].id;
    expect(await camp.saveDraft(db(), welcome, { ...GOOD, audience: 'group:repeat' })).toMatchObject({ ok: true });
    expect(q(`SELECT audience FROM email_campaigns WHERE id = ${welcome}`)).toEqual([{ audience: null }]);
  });

  it('a group the site doesn’t offer is refused (no shop: no buyer groups; no classes: no class-goers)', async () => {
    setSiteKey('testclub');
    for (const g of groups.GROUPS) expect(await camp.saveDraft(db(), null, { ...GOOD, audience: `group:${g}` }), g).toMatchObject({ ok: false, status: 400 });
    expect(await camp.saveDraft(db(), null, { ...GOOD, audience: `tag:${await newTag('VIP')}` })).toMatchObject({ ok: true });
  });

  it('the editor’s count: on the list and in the group, admin only; a suppressed address isn’t counted', async () => {
    setSiteKey('testcandles');
    const get = (a?: string) => audienceRoute.GET(new Request(`http://localhost/api/admin/email/audience${a ? `?audience=${a}` : ''}`));
    expect((await json(await get('group:repeat'))).data).toEqual({ onList: 1, inGroup: 3 });
    expect((await json(await get())).data).toEqual({ onList: 3, inGroup: 3 });
    expect((await get('tag:999')).status).toBe(404);
    // An address with a suppression fingerprint (email_hash is set on confirming) isn't someone it would reach.
    sqlite.exec(`UPDATE newsletter_subscribers SET email_hash = 'h-two' WHERE email = 'two@example.com'; INSERT INTO email_suppressed (email_hash, reason, at) VALUES ('h-two', 'bounced', datetime('now'));`);
    expect((await json(await get('group:repeat'))).data).toEqual({ onList: 0, inGroup: 3 });
    session = null;
    expect((await get('group:repeat')).status).toBe(401);
  });
});

describe('tag routes', () => {
  it('make a tag: names cleaned, any case is the same tag, at most 50', async () => {
    const a = await json(await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: '  Whole\u200bsale\n ' })));
    expect(a.success).toBe(true);
    expect(q('SELECT name FROM contact_tags')).toEqual([{ name: 'Wholesale' }]);
    expect((await json(await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: 'WHOLESALE' })))).data).toEqual(a.data);
    for (const bad of ['', '   ', 'x'.repeat(41), 7, '\u200e\u202e\u2066\u034f\u3164\u2800\u0085']) expect((await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: bad }))).status, JSON.stringify(bad)).toBe(400);
    for (let i = 1; i < tags.TAG_MAX; i++) await newTag(`t${i}`);
    const over = await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: 'one too many' }));
    expect(over.status).toBe(409);
    expect(q('SELECT COUNT(*) AS n FROM contact_tags')).toEqual([{ n: tags.TAG_MAX }]);
  });

  it('only an admin, only from the sign-in address, only a small body with its size', async () => {
    expect((await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: 'x' }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: 'x'.repeat(5000) }))).status).toBe(413);
    const noLength = new Request('http://localhost/api/admin/contacts/tags', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: '{"name":"x"}' });
    expect((await tagsRoute.POST(noLength)).status).toBe(411);
    session = null;
    expect((await tagsRoute.POST(req('/api/admin/contacts/tags', 'POST', { name: 'x' }))).status).toBe(401);
    expect((await tagsRoute.GET()).status).toBe(401);
    expect(q('SELECT * FROM contact_tags')).toEqual([]);
  });

  it('tag one person: only someone in Contacts; a new name makes the tag; take it off again', async () => {
    contact('robin@example.com');
    expect((await peopleRoute.POST(req('/api/admin/contacts/tags/people', 'POST', { email: 'stranger@example.com', name: 'VIP' }))).status).toBe(404);
    expect(q('SELECT * FROM contact_tags')).toEqual([]);
    const r = await json(await peopleRoute.POST(req('/api/admin/contacts/tags/people', 'POST', { email: ' Robin@Example.com ', name: 'VIP' })));
    expect(r.success).toBe(true);
    expect(q('SELECT tag_id, email FROM contact_tag_people')).toEqual([{ tag_id: r.data!.tagId, email: 'robin@example.com' }]);
    expect(await tags.tagsOf(db(), 'robin@example.com')).toEqual([{ id: r.data!.tagId, name: 'VIP' }]);
    expect((await peopleRoute.POST(req('/api/admin/contacts/tags/people', 'POST', { email: 'robin@example.com', tagId: 999 }))).status).toBe(404);
    expect((await peopleRoute.DELETE(req('/api/admin/contacts/tags/people', 'DELETE', { email: 'robin@example.com', tagId: r.data!.tagId }))).status).toBe(200);
    expect(q('SELECT * FROM contact_tag_people')).toEqual([]);
    // Stored by normalized address, however it is written.
    await tags.addTag(db(), ' Kai@Example.COM ', r.data!.tagId as number);
    expect(q('SELECT email FROM contact_tag_people')).toEqual([{ email: 'kai@example.com' }]);
    expect(await tags.removeTag(db(), 'KAI@example.com', r.data!.tagId as number)).toBe(true);
  });

  it('rename keeps the id (an email for it follows); a clash is refused; delete takes it off everyone', async () => {
    const vip = await newTag('VIP');
    await newTag('Friends');
    await tags.tagMany(db(), vip, ['a@example.com', 'b@example.com']);
    expect((await tagIdRoute.PATCH(req(`/api/admin/contacts/tags/${vip}`, 'PATCH', { name: 'friends' }), { params: Promise.resolve({ id: String(vip) }) })).status).toBe(409);
    expect((await tagIdRoute.PATCH(req(`/api/admin/contacts/tags/${vip}`, 'PATCH', { name: 'Regulars' }), { params: Promise.resolve({ id: String(vip) }) })).status).toBe(200);
    expect(q(`SELECT name FROM contact_tags WHERE id = ${vip}`)).toEqual([{ name: 'Regulars' }]);
    expect((await tagIdRoute.DELETE(req(`/api/admin/contacts/tags/${vip}`, 'DELETE', {}), { params: Promise.resolve({ id: String(vip) }) })).status).toBe(200);
    expect(q(`SELECT * FROM contact_tag_people`)).toEqual([]);
    expect((await tagIdRoute.DELETE(req(`/api/admin/contacts/tags/${vip}`, 'DELETE', {}), { params: Promise.resolve({ id: String(vip) }) })).status).toBe(404);
  });
});

describe('“Tag everyone shown”', () => {
  const bulk = (body: unknown) => bulkRoute.POST(req('/api/admin/contacts/tags/bulk', 'POST', body));

  it('tags exactly the people the filter shows, worked out again on the server (a sent list is ignored)', async () => {
    buyer('two@example.com', [10, 20]);
    buyer('one@example.com', [10]);
    contact('other@example.com');
    const r = await json(await bulk({ name: 'Regulars', filter: { group: 'repeat' }, emails: ['one@example.com', 'other@example.com'] }));
    expect(r.data).toMatchObject({ shown: 1, added: 1 });
    expect(q('SELECT email FROM contact_tag_people')).toEqual([{ email: 'two@example.com' }]);
    // Again: nobody new.
    expect((await json(await bulk({ name: 'Regulars', filter: { group: 'repeat' } }))).data).toMatchObject({ shown: 1, added: 0 });
    // A search narrows it the same way the page does.
    expect((await json(await bulk({ name: 'O', filter: { status: 'all', q: 'other' } }))).data).toMatchObject({ shown: 1, added: 1 });
  });

  it(`refuses more than ${500} shown, and tags nobody then`, async () => {
    const stmt = sqlite.prepare(`INSERT INTO contact_messages (name, email, message) VALUES ('P', ?, 'Hi')`);
    for (let i = 0; i <= tags.BULK_MAX; i++) stmt.run(`p${i}@example.com`);
    const res = await bulk({ name: 'Everyone', filter: { status: 'all' } });
    expect(res.status).toBe(409);
    expect((await json(res)).error).toMatch(/501 people/);
    expect(q('SELECT * FROM contact_tag_people')).toEqual([]);
    // Exactly 500 is fine, in batches.
    sqlite.exec(`DELETE FROM contact_messages WHERE email = 'p0@example.com'`);
    expect((await json(await bulk({ name: 'Everyone', filter: { status: 'all' } }))).data).toMatchObject({ shown: 500, added: 500 });
  });

  it('only an admin from the sign-in address', async () => {
    contact('a@example.com');
    expect((await bulkRoute.POST(req('/api/admin/contacts/tags/bulk', 'POST', { name: 'X', filter: {} }, { origin: 'https://evil.example' }))).status).toBe(403);
    session = null;
    expect((await bulk({ name: 'X', filter: {} })).status).toBe(401);
    expect(q('SELECT * FROM contact_tags')).toEqual([]);
  });
});

describe('tag names: what makes two the same tag', () => {
  it('characters that show nothing are taken out: "VIP" and "VIP" with a direction mark, a joiner or a filler are one tag', async () => {
    const vip = await newTag('VIP');
    for (const look of ['VIP\u200e', '\u202eVIP\u202c', 'V\u034fIP', 'VIP\ufe0f', '\u2066VIP\u2069', 'VIP\u{e0041}', 'VIP\u3164', 'V\u0085IP'.replace('\u0085', ''), 'VIP\u2800'])
      expect(await tags.findOrCreateTag(db(), look), JSON.stringify(look)).toEqual({ ok: true, id: vip });
    // A control character in the middle is a space, not glued letters.
    expect(tags.cleanTagName('Trade\u0085show')).toBe('Trade show');
    expect(q('SELECT COUNT(*) AS n FROM contact_tags')).toEqual([{ n: 1 }]);
  });

  it('every default-ignorable character is taken out too (Khmer U+17B4/17B5, Mongolian U+180B-180D/180F), and a lone combining mark is no name', async () => {
    const vip = await newTag('VIP');
    for (const look of ['VIP\u17b4', '\u17b5VIP', 'V\u180bIP', 'VI\u180cP', 'VIP\u180d', 'VIP\u180f'])
      expect(await tags.findOrCreateTag(db(), look), JSON.stringify(look)).toEqual({ ok: true, id: vip });
    for (const bad of ['\u0301', ' \u0301\u0302 ', '\u17b4\u0301']) expect(tags.cleanTagName(bad), JSON.stringify(bad)).toBeNull();
    // An accent on a letter is still a name.
    expect(tags.cleanTagName('e\u0301')).toBe('é');
  });

  it('any letters, not only A-Z: "Éclair" and "éclair" are one tag', async () => {
    const a = await newTag('Éclair');
    expect(await tags.findOrCreateTag(db(), 'éCLAIR')).toEqual({ ok: true, id: a });
    expect(await tags.findOrCreateTag(db(), 'E\u0301clair')).toEqual({ ok: true, id: a });
    expect(q('SELECT name, name_key FROM contact_tags')).toEqual([{ name: 'Éclair', name_key: 'éclair' }]);
    await newTag('Straße');
    expect(await tags.renameTag(db(), a, 'STRASSE')).toMatchObject({ ok: true });
    expect(await tags.renameTag(db(), a, 'straße')).toMatchObject({ ok: false, status: 409 });
  });

  it('a rename that loses a race for the name is a 409, not an error', async () => {
    const a = await newTag('Alpha');
    await newTag('Beta');
    // The other tag takes the name between the check and the update: the check sees nothing.
    const racy = { ...db(), prepare: (sql: string) => (sql.includes('name_key = ? AND id <> ?') ? { bind: () => ({ first: async () => null }) } : db().prepare(sql)) } as unknown as D1Database;
    expect(await tags.renameTag(racy, a, 'beta')).toEqual({ ok: false, status: 409, error: 'Another tag already has that name.' });
  });

  it('tagging many people is one statement, all or nothing', async () => {
    const vip = await newTag('VIP');
    let statements = 0;
    const counted = { ...db(), prepare: (sql: string) => (statements++, db().prepare(sql)) } as unknown as D1Database;
    const emails = Array.from({ length: tags.BULK_MAX }, (_, i) => `P${i}@Example.com `);
    expect(await tags.tagMany(counted, vip, emails)).toBe(tags.BULK_MAX);
    expect(statements).toBe(1);
    expect(q(`SELECT email FROM contact_tag_people WHERE email = 'p7@example.com'`)).toEqual([{ email: 'p7@example.com' }]);
    expect(await tags.tagMany(db(), vip, emails)).toBe(0);
  });
});

describe('keeping and deleting tags', () => {
  it('deleting someone’s data still works on a database without 0103 yet', async () => {
    sqlite.exec('DROP TABLE contact_tag_people');
    contact('robin@example.com');
    await deleteDataByEmail(db(), 'robin@example.com');
    expect(q(`SELECT COUNT(*) AS n FROM contact_messages`)).toEqual([{ n: 0 }]);
  });

  it('deleting someone’s data takes their tags off', async () => {
    const vip = await newTag('VIP');
    contact('robin@example.com');
    await tags.tagMany(db(), vip, ['robin@example.com', 'kai@example.com']);
    await deleteDataByEmail(db(), 'Robin@Example.com');
    expect(q('SELECT email FROM contact_tag_people')).toEqual([{ email: 'kai@example.com' }]);
  });

  it('the daily cleanup drops a tag 90 days after the site holds nothing else about the person', async () => {
    const vip = await newTag('VIP');
    contact('known@example.com');
    await tags.tagMany(db(), vip, ['known@example.com', 'gone@example.com', 'recent@example.com']);
    sqlite.exec(`UPDATE contact_tag_people SET at = datetime('now', '-91 days') WHERE email <> 'recent@example.com'`);
    const r = await purgeExpiredData(db());
    expect(r.contactTags).toBe(1);
    expect(q('SELECT email FROM contact_tag_people ORDER BY email')).toEqual([{ email: 'known@example.com' }, { email: 'recent@example.com' }]);
  });
});

describe('the privacy policy', () => {
  async function policyText() {
    const { loadPrivacyData, PrivacyBody } = await import('@/components/policies/PrivacyBody');
    const { getSitePolicy } = await import('@/lib/privacy-policy');
    const { renderToStaticMarkup } = await import('react-dom/server');
    return renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null))).replace(/<[^>]+>/g, '');
  }

  it('says notes and labels everywhere, and that an email may go to part of the list only where there is a list', async () => {
    setSiteKey('testcandles');
    const off = await policyText();
    expect(off).toContain('We may keep short private notes and labels (tags, such as “wholesale”) about you');
    expect(off).not.toMatch(/only part of the list/);
    subscribe('robin@example.com');
    const on = await policyText();
    expect(on).toContain('An email may go to only part of the list, chosen from what we already know');
    expect(on).toContain('It still goes only to people who joined the list.');
  });
});

describe('the showcase', () => {
  it('serves none of the new routes', () => {
    for (const p of ['/api/admin/contacts/tags', '/api/admin/contacts/tags/1', '/api/admin/contacts/tags/people', '/api/admin/contacts/tags/bulk', '/api/admin/email/audience']) expect(showcaseAllows(p)).toBe(false);
  });
});
