// Page builder, phase 5: photo focus points, share pictures and search text on every page, the Video
// section, starting layouts for new pages, and scheduled publish.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { parseVideo, embedUrl } = await import('@/lib/video');
const { focusPosition } = await import('@/lib/builder/types');
const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { STARTERS, starterDoc } = await import('@/components/site-sections/defaults');
const { firstPhoto, pageMetadata, shareImageUrl } = await import('@/lib/page-meta');
const { IMAGE_URL } = await import('@/lib/catalog-validate');
const { buildCsp } = await import('@/lib/security-headers');
const store = await import('@/lib/builder/store');
const { getPageInfo, originalDoc } = await import('@/lib/site-pages');
const create = await import('@/app/api/admin/pages/route');
const schedule = await import('@/app/api/admin/pages/[key]/schedule/route');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
});

const json = (method: string, body?: unknown) =>
  new Request('http://localhost/api/admin/pages', { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
const strict = { strict: true, isImageUrl: (u: string) => IMAGE_URL.test(u), kind: 'page' };
const doc = (sections: unknown[]) => ({ version: 1, sections });

describe('video links', () => {
  it('reads YouTube and Vimeo links as copied from the browser or the Share button', () => {
    expect(parseVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42')).toEqual({ provider: 'youtube', id: 'dQw4w9WgXcQ', start: 42 });
    expect(parseVideo('https://youtu.be/dQw4w9WgXcQ?t=1m30s')).toEqual({ provider: 'youtube', id: 'dQw4w9WgXcQ', start: 90 });
    expect(parseVideo('https://m.youtube.com/shorts/dQw4w9WgXcQ')).toMatchObject({ provider: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(parseVideo('https://vimeo.com/76979871')).toEqual({ provider: 'vimeo', id: '76979871', hash: '', start: 0 });
    expect(parseVideo('https://vimeo.com/76979871/8272103f6e')).toMatchObject({ id: '76979871', hash: '8272103f6e' });
    expect(parseVideo('https://player.vimeo.com/video/76979871?h=8272103f6e')).toMatchObject({ hash: '8272103f6e' });
  });

  it('refuses anything else', () => {
    for (const bad of ['https://evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'https://youtube.com/watch?v=short', 'not a link', 'https://vimeo.com/about', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ']) {
      expect(parseVideo(bad), bad).toBeNull();
    }
  });

  it('plays from youtube-nocookie and Vimeo with do-not-track, which the CSP allows and nothing else', () => {
    expect(embedUrl(parseVideo('https://youtu.be/dQw4w9WgXcQ?t=5')!)).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1&start=5');
    expect(embedUrl(parseVideo('https://vimeo.com/76979871/8272103f6e')!)).toBe('https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=8272103f6e');
    const frames = /frame-src ([^;]+)/.exec(buildCsp(false))![1];
    expect(frames).toContain('https://www.youtube-nocookie.com');
    expect(frames).toContain('https://player.vimeo.com');
    expect(frames).not.toMatch(/https:\/\/(www\.)?youtube\.com/);
  });

  it('a video section saves while the link is being typed, but publishes only with a playable link', () => {
    const v = (url: string) => doc([{ id: 'v1', type: 'video', content: { ...SECTION_DEFS.video.defaults(), url }, layout: {} }]);
    expect(validateDoc(v('https://youtu'), SECTION_DEFS, { ...strict, strict: false }).ok).toBe(true);
    expect(validateDoc(v('https://example.com/clip.mp4'), SECTION_DEFS, strict)).toMatchObject({ ok: false, error: expect.stringMatching(/not a YouTube or Vimeo link/) });
    expect(validateDoc(v(''), SECTION_DEFS, strict)).toMatchObject({ ok: false, error: expect.stringMatching(/video link is empty/) });
    expect(validateDoc(v('https://youtu.be/dQw4w9WgXcQ'), SECTION_DEFS, strict).ok).toBe(true);
  });
});

describe('photo focus points', () => {
  it('reads "x y" percentages; the centre and anything else mean no change', () => {
    expect(focusPosition('30 20')).toBe('30% 20%');
    expect(focusPosition('50 50')).toBeUndefined();
    expect(focusPosition('101 0')).toBeUndefined();
    expect(focusPosition('30% 20%; background:url(x)')).toBeUndefined();
    expect(focusPosition(undefined)).toBeUndefined();
  });

  it('is kept next to its photo (also inside lists), and dropped without a photo or when unreadable', () => {
    const r = validateDoc(
      doc([
        { id: 'h', type: 'hero', content: { title: 'Hi', image: '/api/images/a.webp', imageFocus: '20 80' }, layout: {} },
        { id: 'i', type: 'imageText', content: { title: 'Hi', image: '', imageFocus: '20 80' }, layout: {} },
        { id: 'g', type: 'gallery', content: { photos: [{ image: '/api/images/b.webp', imageFocus: '70 10' }, { image: '/api/images/c.webp', imageFocus: 'evil' }] }, layout: {} },
      ]),
      SECTION_DEFS,
      strict
    );
    if (!r.ok) throw new Error(r.error);
    const [hero, split, gallery] = r.value.sections;
    expect(hero.content.imageFocus).toBe('20 80');
    expect(split.content).not.toHaveProperty('imageFocus');
    const photos = gallery.content.photos as Record<string, unknown>[];
    expect(photos[0].imageFocus).toBe('70 10');
    expect(photos[1]).not.toHaveProperty('imageFocus');
  });
});

describe('starting layouts', () => {
  it('each one can be published as it is, with the page name as its main heading', () => {
    for (const st of STARTERS) {
      const d = starterDoc('Spring fair', st.key);
      const r = validateDoc(d, SECTION_DEFS, strict);
      expect(r.ok ? true : r.error, st.key).toBe(true);
      expect(d.sections[0].content.title, st.key).toBe('Spring fair');
      // Nothing in it is dropped or changed by the check (it may only add a newer field's default).
      if (r.ok) expect(r.value, st.key).toMatchObject(d);
    }
  });

  it('the newer layouts use no one shop’s words', () => {
    for (const key of ['contact', 'services', 'team', 'legal', 'links'] as const) {
      const text = JSON.stringify(starterDoc('Spring fair', key));
      expect(text, key).not.toMatch(/bespoke|menu|maker|piece/i);
    }
  });

  it('a new page remembers its layout, so History offers that one as the original', async () => {
    const res = await create.POST(json('POST', { title: 'Questions', starter: 'faq' }));
    const key = ((await res.json()) as { data: { key: string } }).data.key;
    const info = (await getPageInfo(d1(sqlite), key))!;
    expect(info.starter).toBe('faq');
    expect((await originalDoc(d1(sqlite), info)).sections.map((s) => s.type)).toEqual(['text', 'faq', 'cta']);
    // An unknown layout falls back to blank.
    const other = await create.POST(json('POST', { title: 'Other', starter: 'evil' }));
    const k2 = ((await other.json()) as { data: { key: string } }).data.key;
    expect((await store.getPageState(d1(sqlite), k2)).draft!.sections.map((s) => s.type)).toEqual(['text']);
  });
});

describe('scheduled publish', () => {
  const T = Date.parse('2026-12-20T17:00:00Z');
  const v1 = doc([{ id: 'a', type: 'text', content: { title: 'Now', body: 'Live today.' }, layout: {} }]);
  const v2 = doc([{ id: 'a', type: 'text', content: { title: 'Holiday', body: 'Closed until the 5th.' }, layout: {} }]);

  it('goes live the first time the page is read after its time, once, and keeps an unrelated draft', async () => {
    const db = d1(sqlite);
    await store.publishDoc(db, 'maker', v1 as never);
    await store.scheduleDoc(db, 'maker', v2 as never, new Date(T).toISOString());
    await store.saveDraft(db, 'maker', v1 as never);
    expect((await store.getPublishedDoc(db, 'maker', T - 1000))!.sections[0].content.title).toBe('Now');
    expect((await store.getPublishedDoc(db, 'maker', T + 1000))!.sections[0].content.title).toBe('Holiday');
    expect((await store.getPublishedDoc(db, 'maker', T + 2000))!.sections[0].content.title).toBe('Holiday');
    const st = await store.getPageState(db, 'maker', T + 3000);
    expect(st.scheduled).toBeNull();
    expect(st.versions).toHaveLength(2); // the first publish and the scheduled one, not one per read
    expect(st.draft).not.toBeNull();
  });

  it('a manual Publish before the time keeps the schedule (it still replaces the page later)', async () => {
    const db = d1(sqlite);
    await store.scheduleDoc(db, 'home', v2 as never, new Date(T).toISOString());
    await store.publishDoc(db, 'home', v1 as never);
    expect((await store.getPageState(db, 'home', T - 1)).scheduledAt).toBe(new Date(T).toISOString());
    expect((await store.getPublishedDoc(db, 'home', T + 1))!.sections[0].content.title).toBe('Holiday');
  });

  it('a new page scheduled for later stays off the site until then; the daily job and the admin list publish it too', async () => {
    const db = d1(sqlite);
    const res = await create.POST(json('POST', { title: 'Spring fair' }));
    const key = ((await res.json()) as { data: { key: string } }).data.key;
    await store.scheduleDoc(db, key, starterDoc('Spring fair', 'event'), new Date(T).toISOString());
    expect(await store.getPublishedBySlug(db, 'spring-fair', T - 1)).toBeNull();
    expect(await store.publishDueSchedules(db, T - 1)).toBe(0);
    expect(await store.publishDueSchedules(db, T + 1)).toBe(1);
    expect((await store.getPublishedBySlug(db, 'spring-fair', T + 2))?.title).toBe('Spring fair');
  });

  it('unpublishing a page cancels its schedule, so it does not come back', async () => {
    const db = d1(sqlite);
    const res = await create.POST(json('POST', { title: 'Fair' }));
    const key = ((await res.json()) as { data: { key: string } }).data.key;
    await store.publishDoc(db, key, v1 as never);
    await store.scheduleDoc(db, key, v2 as never, new Date(T).toISOString());
    await store.unpublishCustomPage(db, key);
    expect(await store.getPublishedBySlug(db, 'fair', T + 1)).toBeNull();
  });

  it('the API checks the page as strictly as Publish and wants a time in the coming year', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const put = (body: unknown) => schedule.PUT(json('PUT', body), ctx('maker'));
    expect((await put({ doc: v2, at: future })).status).toBe(200);
    expect((await store.getPageState(d1(sqlite), 'maker')).scheduledAt).toBe(future);
    expect(await (await put({ doc: v2, at: new Date(Date.now() - 1000).toISOString() })).json()).toMatchObject({ error: expect.stringMatching(/at least a minute from now/) });
    expect((await put({ doc: v2, at: new Date(Date.now() + 400 * 86_400_000).toISOString() })).status).toBe(400);
    expect((await put({ doc: v2, at: 'soon' })).status).toBe(400);
    const empty = doc([{ id: 'a', type: 'text', content: { title: '', body: '' }, layout: {} }]);
    expect((await put({ doc: empty, at: future })).status).toBe(400);
    expect((await schedule.DELETE(json('DELETE'), ctx('maker'))).status).toBe(200);
    expect((await store.getPageState(d1(sqlite), 'maker')).scheduled).toBeNull();
    session = { user: { role: 'customer' } };
    expect((await put({ doc: v2, at: future })).status).toBe(401);
  });
});

describe('share pictures and search text', () => {
  it('uses the share picture, or else the first visible photo, as an absolute 1200-wide link', () => {
    const d = doc([
      { id: 'x', type: 'hero', hidden: true, content: { image: '/api/images/hidden.webp' }, layout: {} },
      { id: 'y', type: 'text', content: { title: 'Hi' }, layout: {} },
      { id: 'z', type: 'gallery', content: { photos: [{ image: '/api/images/g.webp' }] }, layout: {} },
    ]) as never;
    expect(firstPhoto(d)).toBe('/api/images/g.webp');
    expect(shareImageUrl('/api/images/g.webp', 'https://shop.example')).toBe('https://shop.example/api/images/g.webp?w=1200');
    expect(shareImageUrl('/placeholders/a.jpg', 'https://shop.example')).toBe('https://shop.example/placeholders/a.jpg');
    const m = pageMetadata({ title: 'Care', description: '', shareImage: '', doc: d, path: '/care' });
    // Next.js merges openGraph shallowly: the whole object must be there.
    expect(m.openGraph).toMatchObject({ title: 'Care | 4U3D', type: 'website', description: expect.any(String), images: [{ url: expect.stringMatching(/\/api\/images\/g\.webp\?w=1200$/) }] });
    expect(m).not.toHaveProperty('description'); // empty: the site-wide one stays
    expect(m.twitter).toMatchObject({ card: 'summary_large_image' });
    expect(pageMetadata({ path: '/', doc: doc([]) as never }).twitter).toMatchObject({ card: 'summary' });
  });
});
