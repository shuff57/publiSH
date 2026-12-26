// "Make it yours" (lib/make-it-yours.ts): four self-serve steps after the owner's first build. The tour is kept in
// the Get started answers, preserves the client’s explicit choices, survives Get started's
// own saves, and is offered only on a client's preview once Home has been published.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';
import type { PageDoc } from '@/lib/builder/types';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const miy = await import('@/lib/make-it-yours');
const sp = await import('@/lib/site-profile');
const { readTour } = await import('@/lib/make-it-yours-data');
const { publishDoc, saveDraft } = await import('@/lib/builder/store');
const { setSiteKey } = await import('@/lib/site');
const { templateDoc } = await import('@/components/site-sections/templates');
const tourRoute = await import('@/app/api/admin/profile/tour/route');
const profileRoute = await import('@/app/api/admin/profile/route');
const { saveGoogleReviewLink } = await import('@/lib/review-links');

const isImage = (u: string) => u.startsWith('/api/images/') || u.startsWith('/templates/');
const db = () => d1(sqlite);

beforeEach(() => {
  for (const k of ['PREVIEW', 'TRIAL', 'SHOP_ENV']) delete process.env[k];
  setSiteKey(undefined);
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

const withContent = (d: PageDoc, id: string, patch: Record<string, unknown>): PageDoc => ({
  ...d,
  sections: d.sections.map(s => s.id === id ? { ...s, content: { ...s.content, ...patch } as PageDoc['sections'][number]['content'] } : s),
});

describe('steps and progress', () => {
  const at = '2026-12-21T10:00:00.000Z';
  it('retains progress and lets the client revisit skipped steps', () => {
    let tour = miy.applyTour(miy.EMPTY_TOUR, { action: 'skip', step: 'look' }, at);
    expect(miy.tourView(tour).current?.id).toBe('words');
    tour = miy.applyTour(tour, { action: 'again', step: 'look' }, at);
    expect(miy.tourView(tour).current?.id).toBe('look');
    for (const step of miy.TOUR_STEPS) tour = miy.applyTour(tour, { action: 'done', step }, at);
    expect(miy.tourView(tour).finished).toBe(true);
    expect(miy.tourView(tour).doneCount).toBe(4);
    expect(miy.applyTour(tour, { action: 'start' }, '2026-12-22T10:00:00.000Z').startedAt).toBe(at);
  });
  it('ignores invalid actions and preserves valid older stored tours', () => {
    expect(miy.isTourAction({ action: 'done', step: 'publish' })).toBe(false);
    expect(miy.isTourAction({ action: 'done', step: 'look' })).toBe(true);
    expect(miy.cleanTour({ startedAt: at, base: { obsolete: true }, marks: { look: 'done', extra: 'done' } })).toEqual({ startedAt: at, marks: { look: 'done' } });
    expect(miy.cleanTour({ marks: { look: 'done' } })).toEqual(miy.EMPTY_TOUR);
  });
  it('recognizes the correct page and panel', () => {
    expect(miy.onStepPage('/admin/pages/home?panel=looks', '/admin/pages/home', 'looks')).toBe(true);
    expect(miy.onStepPage('/admin/pages/home?panel=looks', '/admin/pages/home', null)).toBe(false);
  });
});

describe('the tour route and where it is offered', () => {
  const post = (body: unknown) =>
    tourRoute.POST(new Request('http://localhost/api/admin/profile/tour', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }));
  const put = (body: unknown) =>
    profileRoute.PUT(new Request('http://localhost/api/admin/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }));
  // As the editor's Publish does it (app/api/admin/pages/[key] POST): a template's look becomes the site style, not part of the page.
  const firstBuild = async () => {
    const page = templateDoc('candles', 'Test Candle Co');
    delete page.look;
    delete page.policy;
    await publishDoc(db(), 'home', page);
  };

  it('not before the owner’s first build (Home published), and only on a preview', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    expect(await readTour(db(), sp.EMPTY_PROFILE)).toBeNull();
    expect((await post({ action: 'start' })).status).toBe(409);
    await firstBuild();
    expect(await readTour(db(), sp.EMPTY_PROFILE)).not.toBeNull();
    delete process.env.PREVIEW;
    expect(await readTour(db(), sp.EMPTY_PROFILE)).toBeNull();
    expect((await post({ action: 'start' })).status).toBe(409);
  });

  it('never on publiSH’s own site', async () => {
    setSiteKey('showcase');
    process.env.PREVIEW = 'open';
    await firstBuild();
    expect(await readTour(db(), sp.EMPTY_PROFILE)).toBeNull();
  });

  it('start, Done and Skip save the tour; draft edits do not mark a step done or publish', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    expect((await put({ profile: { name: 'Ridgeview Clay' } })).status).toBe(200);
    const started = await post({ action: 'start' });
    expect(started.status).toBe(200);
    expect(((await started.json()) as { data: { started: boolean } }).data.started).toBe(true);
    expect((await post({ action: 'skip', step: 'look' })).status).toBe(200);
    // A Get started tab sending an old, empty tour must not wipe it.
    expect((await put({ profile: { name: 'Ridgeview Clay', tagline: 'Pots', tour: miy.EMPTY_TOUR } })).status).toBe(200);
    let stored = await sp.getProfile(db(), isImage);
    expect(stored.profile.tagline).toBe('Pots');
    expect(stored.profile.tour.marks).toEqual({ look: 'skipped' });
    // Two sections' words changed in the draft: the client still decides when the step is done.
    const published = (await import('@/lib/builder/store')).getPageState;
    const before = (await published(db(), 'home')).published!;
    const ids = before.sections.map((s) => s.id);
    const edited = withContent(withContent(before, ids[0], { title: 'Ridgeview Clay' }), ids[1], { heading: 'Our own words', title: 'Our own words' });
    await saveDraft(db(), 'home', edited);
    const view = await readTour(db(), stored.profile);
    expect(view?.steps.find((s) => s.id === 'words')?.status).toBe('todo');
    expect(view?.current?.id).toBe('words');
    // Done saves only the tour, in one statement; the answers stay.
    expect((await post({ action: 'done', step: 'photos' })).status).toBe(200);
    stored = await sp.getProfile(db(), isImage);
    expect(stored.profile.name).toBe('Ridgeview Clay');
    expect(stored.profile.tour.marks).toMatchObject({ look: 'skipped', photos: 'done' });
    expect(stored.profile.tour.marks.words).toBeUndefined();
    // Still the owner's first build live: the tour publishes nothing.
    expect((await published(db(), 'home')).published).toEqual(before);
  });

  it('keeps newer tour progress when an older profile save finishes afterward', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    await sp.saveProfile(db(), { ...sp.EMPTY_PROFILE, name: 'Before' });
    const stale = (await sp.getProfile(db(), isImage)).profile;
    expect((await post({ action: 'skip', step: 'look' })).status).toBe(200);
    await sp.saveProfile(db(), { ...stale, name: 'After' });
    const saved = (await sp.getProfile(db(), isImage)).profile;
    expect(saved.name).toBe('After');
    expect(saved.tour.marks.look).toBe('skipped');
  });

  it('preserves both marks when tour requests happen at the same time', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    const responses = await Promise.all([post({ action: 'done', step: 'look' }), post({ action: 'done', step: 'photos' })]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    const saved = (await sp.getProfile(db(), isImage)).profile;
    expect(saved.tour.marks).toMatchObject({ look: 'done', photos: 'done' });
  });

  it('a started tour remains available after the preview launches', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    expect((await post({ action: 'start' })).status).toBe(200);
    delete process.env.PREVIEW;
    const saved = (await sp.getProfile(db(), isImage)).profile;
    expect(await readTour(db(), saved)).not.toBeNull();
    expect((await post({ action: 'done', step: 'look' })).status).toBe(200);
  });

  it('a review-link save and a tour save both survive concurrent requests', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    await Promise.all([saveGoogleReviewLink(db(), 'https://g.page/r/test/review'), post({ action: 'done', step: 'look' })]);
    const saved = (await sp.getProfile(db(), isImage)).profile;
    expect(saved.googleReview).toBe('https://g.page/r/test/review');
    expect(saved.tour.marks.look).toBe('done');
  });

  it('an unrelated save from an older setup tab preserves a newer review link', async () => {
    const old = 'https://g.page/r/old/review';
    const newer = 'https://g.page/r/new/review';
    await put({ profile: { name: 'Before', googleReview: old } });
    await saveGoogleReviewLink(db(), newer);
    expect((await put({ profile: { name: 'After', googleReview: old }, seen: { googleReview: old } })).status).toBe(200);
    expect((await sp.getProfile(db(), isImage)).profile.googleReview).toBe(newer);
    expect((await put({ profile: { name: 'After', googleReview: old }, seen: { googleReview: newer } })).status).toBe(200);
    expect((await sp.getProfile(db(), isImage)).profile.googleReview).toBe(old);
  });

  it('an invalid stored tour does not prevent saving valid setup answers', async () => {
    sqlite.prepare('INSERT INTO site_profile (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)')
      .run(JSON.stringify({ name: 'Before', tour: 'not a tour' }));
    expect((await put({ profile: { name: 'After' } })).status).toBe(200);
    const saved = (await sp.getProfile(db(), isImage)).profile;
    expect(saved.name).toBe('After');
    expect(saved.tour).toEqual(miy.EMPTY_TOUR);
  });

  it('checking or starting the tour does not publish scheduled pages', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    const due = JSON.stringify(templateDoc('candles', 'Scheduled page'));
    sqlite.prepare("UPDATE site_pages SET scheduled = ?, scheduled_at = '2000-01-01T00:00:00.000Z' WHERE key = 'home'").run(due);
    await readTour(db(), sp.EMPTY_PROFILE);
    expect((await post({ action: 'start' })).status).toBe(200);
    const row = sqlite.prepare("SELECT scheduled FROM site_pages WHERE key = 'home'").all()[0] as { scheduled: string | null };
    expect(row.scheduled).toBe(due);
  });

  it('refuses a bad action and a stored row it cannot read', async () => {
    setSiteKey('testcandles');
    process.env.PREVIEW = 'open';
    await firstBuild();
    expect((await post({ action: 'done', step: 'nope' })).status).toBe(400);
    sqlite.exec(`INSERT INTO site_profile (id, data, updated_at) VALUES (1, 'not json', CURRENT_TIMESTAMP)`);
    expect((await post({ action: 'start' })).status).toBe(500);
    expect((sqlite.prepare('SELECT data FROM site_profile WHERE id = 1').all()[0] as { data: string }).data).toBe('not json');
  });
});
