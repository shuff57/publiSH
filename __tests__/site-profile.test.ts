// Get started (lib/site-profile.ts): the answers are cleaned, counted, saved, and put into a page by
// "Fill this page" without ever duplicating a section or blanking what is there.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_SITES } from './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const sp = await import('@/lib/site-profile');
const { getChecklist } = await import('@/lib/site-profile-checklist');
const { publishDoc, setPageShare } = await import('@/lib/builder/store');
const { setSiteKey } = await import('@/lib/site');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { importedPageReview } = await import('@/components/site-sections/checks');
const { templateDoc } = await import('@/components/site-sections/templates');
const route = await import('@/app/api/admin/profile/route');
const done = await import('@/app/api/admin/profile/done/route');
const mail = await import('@/lib/email/send');

const isImage = (u: string) => u.startsWith('/api/images/') || u.startsWith('/templates/');
const db = () => d1(sqlite);

beforeEach(() => {
  for (const k of ['PREVIEW', 'TRIAL', 'SHOP_ENV']) delete process.env[k];
  setSiteKey(undefined);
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

  it('points to remaining studio starter copy and imported photo descriptions, then keeps descriptions on a refill', () => {
    const starter = templateDoc('studio', 'Ridgeview Clay');
    const profile = answers();
    const { doc } = sp.fillPage(starter, profile, SECTION_DEFS);
    const about = doc.sections.find((section) => section.id === 'studio-about')!;
    const gallery = doc.sections.find((section) => section.type === 'gallery')!;
    expect(importedPageReview(doc, starter)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: about.id, copy: true }),
      expect.objectContaining({ id: gallery.id, photos: [expect.objectContaining({ text: expect.stringContaining('3 photos') })] }),
    ]));
    const photos = gallery.content.photos;
    if (!Array.isArray(photos)) throw new Error('Gallery did not have photos');
    photos.forEach((photo, i) => { photo.alt = `Detailed photo ${i + 1}`; });
    about.content.lede = 'Repairs by appointment.';
    const refill = sp.fillPage(doc, profile, SECTION_DEFS);
    const nextGallery = refill.doc.sections.find((section) => section.id === gallery.id);
    expect(nextGallery?.content.photos).toEqual(photos);
    expect(importedPageReview(refill.doc, starter).some((issue) => issue.id === gallery.id || (issue.id === about.id && issue.copy))).toBe(false);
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

  it('fills the name and introduction of an opening scene, keeping its art and hotspots', () => {
    const doc = templateDoc('tutor', 'Brightpath Tutoring');
    const [scene] = doc.sections;
    const profile = sp.cleanProfile({ name: 'Ridgeview Tutoring', tagline: 'Maths at your pace' }, isImage);
    const { doc: filled } = sp.fillPage(doc, profile, SECTION_DEFS);
    expect(filled.sections[0].content).toEqual({ ...scene.content, title: profile.name, text: profile.tagline });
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

  it('does not mark an empty profile or a console-only email as sent', async () => {
    expect((await done.POST(req('POST'))).status).toBe(400);
    await sp.saveProfile(db(), sp.EMPTY_PROFILE);
    expect((await done.POST(req('POST'))).status).toBe(400);
    await sp.saveProfile(db(), answers());
    expect((await done.POST(req('POST'))).status).toBe(503);
    expect((await sp.getProfile(db(), isImage)).submittedAt).toBeNull();
  });

  it('keeps the answers after a failed notification, allows retry and prevents duplicate sends', async () => {
    await sp.saveProfile(db(), answers());
    const send = vi.spyOn(mail, 'sendIntakeDone')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ success: true, error: null });
    try {
      expect((await done.POST(req('POST'))).status).toBe(503);
      expect(await sp.getProfile(db(), isImage)).toMatchObject({ submittedAt: null, profile: { name: 'Ridgeview Clay' } });
      const both = await Promise.all([done.POST(req('POST')), done.POST(req('POST'))]);
      expect(both.map(res => res.status).sort()).toEqual([200, 409]);
      expect((await sp.getProfile(db(), isImage)).submittedAt).toBeTruthy();
      expect((await done.POST(req('POST'))).status).toBe(200);
      expect(send).toHaveBeenCalledTimes(2);
      sqlite.exec("UPDATE site_profile SET submitted_at = datetime('now', '-2 hours')");
      expect((await done.POST(req('POST'))).status).toBe(200);
      expect(send).toHaveBeenCalledTimes(3);
    } finally {
      send.mockRestore();
    }
  });

  it('works out the steps from the answers, the Home page, the site’s settings and the ticks', async () => {
    const steps = await getChecklist(db(), { profile: answers({ logo: '/api/images/logo.png', email: 'hi@example.com', domain: 'ridgeviewclay.com', policyChecked: true }), updatedAt: null, submittedAt: null });
    expect(steps.map((s) => [s.id, s.done])).toEqual([['about', false], ['photos', true], ['pages', false], ['search', false], ['launch', true], ['golive', false]]);
    expect(steps[0].items[0]).toMatchObject({ href: '#review', done: false });
    const submitted = await getChecklist(db(), {
      profile: answers({ name: 'Acorn', photos: [], logo: '', phone: '', email: '' }),
      updatedAt: null, submittedAt: '2026-12-19',
    });
    expect(submitted[0].done).toBe(true);
    expect(submitted.find(s => s.id === 'photos')?.done).toBe(false);
    expect(submitted.find(s => s.id === 'launch')?.done).toBe(false);
  });
});

describe('the search and switching-on steps tick from the site’s real settings', () => {
  const item = (steps: Awaited<ReturnType<typeof getChecklist>>, id: string, text: RegExp) => steps.find((s) => s.id === id)!.items.find((i) => text.test(i.label))!;
  const stored = { profile: answers(), updatedAt: null, submittedAt: null };
  const env = (over: Record<string, string | undefined>) => {
    for (const k of ['PREVIEW', 'TRIAL', 'SHOP_ENV']) delete process.env[k];
    Object.assign(process.env, over);
  };

  it('search: the description and share picture follow Home’s settings, and findable follows the stage', async () => {
    setSiteKey('testcandles');
    env({ PREVIEW: 'open', SHOP_ENV: 'staging' });
    await publishDoc(db(), 'home', templateDoc('shop', 'Test'));
    let steps = await getChecklist(db(), stored);
    expect(item(steps, 'search', /search description/).done).toBe(false);
    expect(item(steps, 'search', /share picture/).done).toBe(true); // the template has a photo to share
    expect(item(steps, 'search', /Search engines/).done).toBe(false); // a preview is hidden
    await setPageShare(db(), 'home', { description: 'Soy candles from Stockton.', shareImage: '' });
    steps = await getChecklist(db(), stored);
    expect(item(steps, 'search', /search description/).done).toBe(true);
    env({ PREVIEW: 'open', TRIAL: 'live', SHOP_ENV: 'staging' });
    steps = await getChecklist(db(), stored);
    expect(item(steps, 'search', /Search engines/).done).toBe(true); // a trial is findable
    expect(steps.find((s) => s.id === 'search')!.done).toBe(true);
  });

  it('search: nothing is ticked before Home is published', async () => {
    env({ PREVIEW: 'open' });
    const steps = await getChecklist(db(), stored);
    expect(item(steps, 'search', /search description/).done).toBe(false);
    expect(item(steps, 'search', /share picture/).done).toBe(false);
  });

  it('switching on: contact form, payments (shops only), address and live follow the settings', async () => {
    setSiteKey('4u3d'); // a shop with a contact form and its own address
    env({ SHOP_ENV: 'production' });
    sqlite.exec('UPDATE shop_settings SET live = 0 WHERE id = 1');
    let steps = await getChecklist(db(), stored);
    expect(item(steps, 'golive', /contact form/).done).toBe(true);
    expect(item(steps, 'golive', /Payments/).done).toBe(false);
    expect(item(steps, 'golive', /web address/).done).toBe(true);
    expect(item(steps, 'golive', /open to everyone/).done).toBe(false);
    sqlite.exec('UPDATE shop_settings SET live = 1 WHERE id = 1');
    steps = await getChecklist(db(), stored);
    expect(item(steps, 'golive', /open to everyone/).done).toBe(true);
    // A preview is never open; a trial is. A preview's line leads to the page where its owner asks for it.
    env({ PREVIEW: 'open' });
    expect(item(await getChecklist(db(), stored), 'golive', /open to everyone/)).toMatchObject({ done: false, href: '/admin/open' });
    env({ PREVIEW: 'open', TRIAL: 'live' });
    expect(item(await getChecklist(db(), stored), 'golive', /open to everyone/).done).toBe(true);
  });

  it('switching on: a site that takes orders by message has no payments line, and a workers.dev address is not "your own"', async () => {
    setSiteKey('testcandles');
    env({ PREVIEW: 'open' });
    const steps = await getChecklist(db(), stored);
    expect(steps.find((s) => s.id === 'golive')!.items.some((i) => /Payments/.test(i.label))).toBe(false);
    expect(item(steps, 'golive', /contact form/).done).toBe(false);
    // The candle shop has its own address; a site still on workers.dev does not.
    expect(item(steps, 'golive', /web address/).done).toBe(true);
    const { legal } = TEST_SITES.testdiner;
    const own = legal.siteUrl;
    legal.siteUrl = 'https://testdiner-staging.your-account.workers.dev';
    try {
      setSiteKey('testdiner');
      expect(item(await getChecklist(db(), stored), 'golive', /web address/).done).toBe(false);
    } finally {
      legal.siteUrl = own;
    }
  });
});
