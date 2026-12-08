// Get started (lib/site-profile.ts): the answers are cleaned, counted, saved, and put into a page by
// "Fill this page" without ever duplicating a section or blanking what is there.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const sp = await import('@/lib/site-profile');
const { getChecklist } = await import('@/lib/site-profile-checklist');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { templateDoc } = await import('@/components/site-sections/templates');
const route = await import('@/app/api/admin/profile/route');
const done = await import('@/app/api/admin/profile/done/route');

const isImage = (u: string) => u.startsWith('/api/images/') || u.startsWith('/templates/');
const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

const answers = (over: Partial<import('@/lib/site-profile').SiteProfile> = {}) =>
  sp.cleanProfile(
    {
      name: 'Ridgeview Clay',
      tagline: 'Earthy pottery, welcoming every beginner',
      about: 'We started in a garage.\n\nNow we teach on weekends.',
      services: [{ name: 'Wheel class', text: 'Two hours', price: '$50' }, { name: 'Mug', text: '', price: '$32' }],
      hours: [{ days: 'Saturday', time: '10 am – 4 pm' }],
      address: '1 Clay Lane',
      phone: '(209) 555-0100',
      faqs: [{ q: 'Do I need experience?', a: 'No.' }],
      reviews: [{ text: 'Lovely teacher.', name: 'Ana' }],
      photos: ['/api/images/a.webp', '/api/images/b.webp', '/api/images/c.webp'],
      ...over,
    },
    isImage
  );

describe('the answers', () => {
  it('are cut to their limits, keep only this site’s photos, and drop empty rows', () => {
    const p = sp.cleanProfile({ name: 'x'.repeat(200), photos: ['/api/images/a.webp', 'https://evil.example/x.png', 5], hours: [{ days: '', time: '' }, { days: 'Mon', time: '9' }], extra: 'no', phoneChecked: 'yes' }, isImage);
    expect(p.name).toHaveLength(sp.TEXT_MAX.name);
    expect(p.photos).toEqual(['/api/images/a.webp']);
    expect(p.hours).toEqual([{ days: 'Mon', time: '9' }]);
    expect(p.phoneChecked).toBe(false);
    expect('extra' in p).toBe(false);
    expect(sp.profileProgress(sp.EMPTY_PROFILE)).toEqual({ answered: 0, total: 12 });
    expect(sp.profileProgress(answers()).answered).toBe(9);
  });
});

describe('Fill this page', () => {
  it('fills a template once, adds what is missing before the closing section, and a second press changes nothing', () => {
    const { policy: _k, ...start } = templateDoc('bakery', 'Corner Bakery');
    void _k;
    const first = sp.fillPage(start, answers(), SECTION_DEFS);
    const hero = first.doc.sections.find((s) => s.type === 'hero')!;
    expect(hero.content.title).toBe('Ridgeview Clay');
    expect(first.added.length + first.filled.length).toBeGreaterThan(0);
    for (const t of ['priceList', 'hours', 'reviews', 'faq']) expect(first.doc.sections.filter((s) => s.type === t)).toHaveLength(1);
    const v = validateDoc(first.doc, SECTION_DEFS, { strict: false, isImageUrl: isImage });
    expect(v.ok, v.ok ? '' : v.error).toBe(true);
    const again = sp.fillPage(first.doc, answers(), SECTION_DEFS);
    expect(again.filled).toEqual([]);
    expect(again.added).toEqual([]);
    expect(again.doc.sections).toEqual(first.doc.sections);
  });

  it('never blanks words or a photo already there, and adds nothing without answers', () => {
    const hero = newSection(SECTION_DEFS.hero);
    hero.content.image = '/templates/photos/bagels.webp';
    const doc = { version: 1, sections: [hero] };
    const r = sp.fillPage(doc, sp.cleanProfile({ tagline: 'New line' }, isImage), SECTION_DEFS);
    expect(r.doc.sections).toHaveLength(1);
    expect(r.doc.sections[0].content).toMatchObject({ title: 'A new heading', text: 'New line', image: '/templates/photos/bagels.webp' });
    expect(sp.fillPage(doc, sp.EMPTY_PROFILE, SECTION_DEFS).doc).toEqual(doc);
  });

  it('a new Hours section without hours starts with none, not the sample ones', () => {
    const r = sp.fillPage({ version: 1, sections: [] }, sp.cleanProfile({ address: '1 Clay Lane' }, isImage), SECTION_DEFS);
    expect(r.added).toEqual(['Hours and location']);
    expect(r.doc.sections[0].content).toMatchObject({ hours: [], address: '1 Clay Lane' });
  });
});

describe('saving and the checklist', () => {
  const req = (method: string, body?: unknown) =>
    new Request('http://localhost/api/admin/profile', { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });

  it('saves as typed, and "I’m done" is dated once an hour at most', async () => {
    const put = await route.PUT(req('PUT', { profile: { name: 'Ridgeview Clay', photos: ['/api/images/a.webp'] } }));
    expect(put.status).toBe(200);
    const got = (await (await route.GET()).json()) as { data: { profile: { name: string; photos: string[] }; submittedAt: string | null } };
    expect(got.data.profile.name).toBe('Ridgeview Clay');
    expect(got.data.submittedAt).toBeNull();
    expect(await sp.markSubmitted(db())).toBe(true);
    expect(await sp.markSubmitted(db())).toBe(false);
    expect((await done.POST(new Request('http://localhost/api/admin/profile/done', { method: 'POST', headers: { origin: 'http://localhost' } }))).status).toBe(200);
  });

  it('works out the four steps from the answers, the Home page and the ticks', async () => {
    const steps = await getChecklist(db(), { profile: answers({ logo: '/api/images/logo.png', email: 'hi@example.com', domain: 'ridgeviewclay.com', policyChecked: true }), updatedAt: null, submittedAt: null });
    expect(steps.map((s) => [s.id, s.done])).toEqual([['about', false], ['photos', true], ['pages', false], ['launch', true]]);
    expect(steps[0].items[0].label).toBe('Answer the questions (10 of 12)');
  });
});
