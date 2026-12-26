// Site facts in page words (lib/builder/facts.ts): {phone} and the owner's own {lesson price} filled in
// for visitors and in the editor's preview, never in an address or a picture; Checks for a fact that is
// empty or unknown; Admin → Pages → Site facts saves them, and Get started can't save them away.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import type { PageDoc, Section } from '@/lib/builder/types';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const f = await import('@/lib/builder/facts');
const sp = await import('@/lib/site-profile');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { publishDoc, saveDraft } = await import('@/lib/builder/store');
const { liveDoc } = await import('@/lib/site-pages');
const { factUsage } = await import('@/lib/site-facts');
const factsRoute = await import('@/app/api/admin/site-facts/route');
const profileRoute = await import('@/app/api/admin/profile/route');

const isImage = (u: string) => u.startsWith('/api/images/');
const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const n of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, n), 'utf8'));
});

const VALUES = f.factValues(
  { name: 'Ridgeview Clay', phone: '(555) 010-0100', email: 'hi@example.com', address: '12 Kiln Lane\nChico', hours: 'Mon – Fri: 9 am – 5 pm\nSat: Closed' },
  [{ name: 'Lesson price', value: '$40 an hour' }, { name: 'Season', value: '' }]
);
const sec = (id: string, type: string, content: Record<string, unknown>, extra: Partial<Section> = {}): Section => ({ id, type, content, layout: {}, ...extra }) as Section;
const doc = (...sections: Section[]): PageDoc => ({ version: 1, sections }) as PageDoc;
const req = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });

describe('filling words', () => {
  it('puts known facts in, any case and spacing; leaves an unknown {word} as typed; an empty fact is nothing', () => {
    expect(f.fillText('Call {phone} or {Lesson  Price}.', VALUES)).toBe('Call (555) 010-0100 or $40 an hour.');
    expect(f.fillText('Price {lesson prise}, {season}!', VALUES)).toBe('Price {lesson prise}, !');
    expect(f.fillText('A { phone } and {1st}', VALUES)).toBe('A { phone } and {1st}');
    expect(f.fillText('No facts here', VALUES)).toBe('No facts here');
  });

  it('runs lines together where text cannot break, and keeps marks out of rich text', () => {
    expect(f.fillText('{hours}', VALUES, 'line')).toBe('Mon – Fri: 9 am – 5 pm · Sat: Closed');
    expect(f.fillText('{hours}', VALUES, 'multi')).toBe('Mon – Fri: 9 am – 5 pm\nSat: Closed');
    const marks = f.factValues({ name: '', phone: '**1** [x](https://evil.example)', email: '', address: '', hours: '' }, []);
    expect(f.fillText('Call {phone}', marks, 'rich')).toBe('Call 1 x(https://evil.example)');
  });

  it('fills words, list items and button words, never an address, a picture or a video box', () => {
    const page = doc(
      sec('h', 'hero', { title: 'Call {phone}', text: 'Open {hours}', primary: { label: 'Ring {phone}', href: '/x?{phone}' }, image: '/api/images/{phone}.webp', video: '/v/{phone}.mp4' }),
      sec('t', 'text', { title: 'Plain', body: 'Lessons are {lesson price}.' }),
      sec('o', 'text', { title: 'Nothing to fill', body: 'Just words.' })
    );
    const out = f.fillDoc(page, VALUES, SECTION_DEFS);
    const hero = out.sections[0].content as Record<string, unknown>;
    expect(hero.title).toBe('Call (555) 010-0100');
    expect(hero.text).toBe('Open Mon – Fri: 9 am – 5 pm\nSat: Closed');
    expect(hero.primary).toEqual({ label: 'Ring (555) 010-0100', href: '/x?{phone}' });
    expect(hero.image).toBe('/api/images/{phone}.webp');
    expect(hero.video).toBe('/v/{phone}.mp4');
    expect(out.sections[1].content.body).toBe('Lessons are $40 an hour.');
    // The doc it was given is untouched, and a section with no fact is the same object.
    expect(page.sections[0].content.title).toBe('Call {phone}');
    expect(out.sections[2]).toBe(page.sections[2]);
    // No fact anywhere: the same doc back.
    const plain = doc(sec('o', 'text', { title: 'A', body: 'B' }));
    expect(f.fillDoc(plain, VALUES, SECTION_DEFS)).toBe(plain);
  });

  it('fills the words in list items (questions and answers)', () => {
    const page = doc(sec('q', 'faq', { title: 'Questions', items: [{ q: 'How much?', a: 'Lessons are {lesson price}.' }] }));
    const out = f.fillDoc(page, VALUES, SECTION_DEFS);
    expect((out.sections[0].content.items as { a: string }[])[0].a).toBe('Lessons are $40 an hour.');
  });
});

describe('Checks', () => {
  it('warns about a fact the page uses that is empty, and tips about a {word} that is no fact; hidden sections are skipped', () => {
    const page = doc(
      sec('a', 'text', { title: 'Hi', body: 'Season: {season}. Price: {lesson prise}. Call {phone}.' }),
      sec('b', 'text', { title: '{email}', body: 'x' }, { hidden: true })
    );
    const noEmail = { ...VALUES, email: '' };
    const checks = f.factChecks(page, noEmail, SECTION_DEFS);
    expect(checks.map((c) => [c.id, c.level, c.section])).toEqual([
      ['fact-empty-season', 'fix', 'a'],
      ['fact-unknown-lesson prise', 'tip', 'a'],
    ]);
    expect(checks[0].text).toMatch(/\{season\}/);
  });
});

describe('the owner’s own facts', () => {
  it('keeps good names, and says what is wrong with a bad one', () => {
    expect(f.cleanOwnFacts([{ name: ' Lesson   price ', value: ' $40\nan hour {x} *' }, { name: '', value: '' }])).toEqual({ ok: true, facts: [{ name: 'Lesson price', value: '$40 an hour x' }] });
    expect(f.cleanOwnFacts([{ name: 'Phone', value: '1' }])).toMatchObject({ ok: false, error: expect.stringMatching(/already a site fact/) });
    expect(f.cleanOwnFacts([{ name: 'Season', value: 'a' }, { name: 'season', value: 'b' }])).toMatchObject({ ok: false, error: expect.stringMatching(/twice/) });
    expect(f.cleanOwnFacts([{ name: '2 for 1', value: 'a' }])).toMatchObject({ ok: false });
    expect(f.cleanOwnFacts([{ name: '', value: 'orphan' }])).toMatchObject({ ok: false, error: expect.stringMatching(/needs a name/) });
    expect(f.cleanOwnFacts(Array.from({ length: f.OWN_FACTS_MAX + 1 }, (_, i) => ({ name: `Fact ${String.fromCharCode(97 + i)}`, value: 'v' })))).toMatchObject({ ok: false });
  });

  it('are kept with the saved answers; one that no longer passes leaves the others', () => {
    const p = sp.cleanProfile({ name: 'A', facts: [{ name: 'Season', value: 'Spring' }, { name: 'Phone', value: 'x' }, { name: 'Lesson price', value: '$40' }] }, isImage);
    expect(p.facts).toEqual([{ name: 'Season', value: 'Spring' }, { name: 'Lesson price', value: '$40' }]);
  });
});

describe('on the site', () => {
  it('a published page shows the facts as they are now, with no new Publish', async () => {
    const page = doc(sec('a', 'text', { title: 'Visit', body: 'Call {phone}. Lessons {lesson price}.' }));
    await publishDoc(db(), 'home', page);
    await sp.saveProfile(db(), sp.cleanProfile({ phone: '555 0100', facts: [{ name: 'Lesson price', value: '$40' }] }, isImage));
    expect((await liveDoc(db(), page)).sections[0].content.body).toBe('Call 555 0100. Lessons $40.');
    await sp.saveProfile(db(), sp.cleanProfile({ phone: '555 0199', facts: [{ name: 'Lesson price', value: '$45' }] }, isImage));
    expect((await liveDoc(db(), page)).sections[0].content.body).toBe('Call 555 0199. Lessons $45.');
  });

  it('lists where each fact is used, drafts too', async () => {
    await publishDoc(db(), 'home', doc(sec('a', 'text', { title: 'Hi', body: 'Call {phone}.' })));
    await saveDraft(db(), 'maker', doc(sec('b', 'text', { title: 'Hi', body: '{Lesson Price} and {phone}' })));
    const used = await factUsage(db());
    expect(used.phone).toHaveLength(2);
    expect(used['lesson price']).toHaveLength(1);
  });
});

describe('saving', () => {
  it('Site facts saves only its own answers, and refuses a bad name', async () => {
    await sp.saveProfile(db(), sp.cleanProfile({ name: 'Ridgeview Clay', about: 'We make mugs.', phone: '1' }, isImage));
    const res = await factsRoute.PUT(req('/api/admin/site-facts', { phone: '555 0100', email: 'hi@example.com', address: '12 Kiln Lane', hours: [{ days: 'Mon', time: '9 – 5' }], facts: [{ name: 'Season', value: 'Spring' }] }));
    expect(res.status).toBe(200);
    const { profile } = await sp.getProfile(db(), isImage);
    expect(profile).toMatchObject({ name: 'Ridgeview Clay', about: 'We make mugs.', phone: '555 0100', hours: [{ days: 'Mon', time: '9 – 5' }], facts: [{ name: 'Season', value: 'Spring' }] });
    const bad = await factsRoute.PUT(req('/api/admin/site-facts', { phone: '', facts: [{ name: 'Hours', value: 'x' }] }));
    expect(bad.status).toBe(400);
    expect((await sp.getProfile(db(), isImage)).profile.phone).toBe('555 0100');
  });

  it('a Get started tab left open keeps a phone changed since in Site facts, unless it changed the phone itself', async () => {
    await sp.saveProfile(db(), sp.cleanProfile({ name: 'A', phone: '555 0100' }, isImage));
    const seen = { phone: '555 0100', email: '', address: '', hours: [] };
    await factsRoute.PUT(req('/api/admin/site-facts', { phone: '555 0199' }));
    await profileRoute.PUT(req('/api/admin/profile', { profile: { name: 'A', about: 'New words', phone: '555 0100' }, seen }));
    expect((await sp.getProfile(db(), isImage)).profile).toMatchObject({ phone: '555 0199', about: 'New words' });
    await profileRoute.PUT(req('/api/admin/profile', { profile: { name: 'A', phone: '555 0123' }, seen }));
    expect((await sp.getProfile(db(), isImage)).profile.phone).toBe('555 0123');
  });

  it('Site facts changes only what it sends, and never saves over a stored row it can’t read; Get started still can', async () => {
    await sp.saveProfile(db(), sp.cleanProfile({ name: 'A', phone: '555 0100', email: 'a@example.com' }, isImage));
    await factsRoute.PUT(req('/api/admin/site-facts', { facts: [{ name: 'Season', value: 'Spring' }] }));
    expect((await sp.getProfile(db(), isImage)).profile).toMatchObject({ phone: '555 0100', email: 'a@example.com', facts: [{ name: 'Season', value: 'Spring' }] });
    sqlite.exec(`UPDATE site_profile SET data = '{not json' WHERE id = 1`);
    // Saving one phone over it would lose every other answer (review of #107, 2026-12-12): refused, the row as it was.
    const res = await factsRoute.PUT(req('/api/admin/site-facts', { phone: '1' }));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toMatch(/nothing was saved/);
    expect(sqlite.prepare('SELECT data FROM site_profile WHERE id = 1').all()).toEqual([{ data: '{not json' }]);
    // Get started's whole save is still the way to replace it.
    expect((await profileRoute.PUT(req('/api/admin/profile', { profile: { name: 'B' } }))).status).toBe(200);
    expect((await sp.getProfile(db(), isImage)).profile.name).toBe('B');
  });

  it('Site facts on a new site, with no answers yet, saves them', async () => {
    expect((await factsRoute.PUT(req('/api/admin/site-facts', { phone: '555 0100' }))).status).toBe(200);
    expect((await sp.getProfile(db(), isImage)).profile.phone).toBe('555 0100');
  });

  it('a fact may be called anything, even “constructor”', async () => {
    const v = f.factValues({ name: '', phone: '', email: '', address: '', hours: '' }, [{ name: 'Constructor', value: 'Bob' }, { name: 'Valueof', value: '3' }]);
    expect(f.fillText('{constructor} {valueOf} {toString}', v)).toBe('Bob 3 {toString}');
    await publishDoc(db(), 'home', doc(sec('a', 'text', { title: 'Hi', body: '{constructor} {toString}' })));
    const used = await factUsage(db());
    expect(used.constructor).toEqual(['Home']);
    expect(used.tostring).toEqual(['Home']);
  });

  it('a Get started save keeps the owner’s own facts', async () => {
    await sp.saveProfile(db(), sp.cleanProfile({ name: 'A', facts: [{ name: 'Season', value: 'Spring' }] }, isImage));
    const res = await profileRoute.PUT(req('/api/admin/profile', { profile: { name: 'A', phone: '1', facts: [] } }));
    expect(res.status).toBe(200);
    expect((await sp.getProfile(db(), isImage)).profile.facts).toEqual([{ name: 'Season', value: 'Spring' }]);
  });
});
