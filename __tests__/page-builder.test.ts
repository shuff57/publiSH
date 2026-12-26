// The page builder: what a page may contain (validation), safe rich text, the editing helpers,
// drafts / publish / history in D1, the built-in layouts, and the admin API around them.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { validateDoc } = await import('@/lib/builder/validate');
const { parseInline, paragraphs, plainText, safeHref } = await import('@/lib/builder/rich-text');
const ops = await import('@/lib/builder/ops');
const store = await import('@/lib/builder/store');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { defaultDoc, homeDefault, makerDefault } = await import('@/components/site-sections/defaults');
const { IMAGE_URL } = await import('@/lib/catalog-validate');
const { SAMPLE_MAKER } = await import('@/lib/maker');
const { getPageDoc } = await import('@/lib/site-pages');
const route = await import('@/app/api/admin/pages/[key]/route');
const versionRoute = await import('@/app/api/admin/pages/[key]/versions/[id]/route');

const strict = { strict: true, isImageUrl: (u: string) => IMAGE_URL.test(u) };
const loose = { ...strict, strict: false };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
});

const text = (over: Record<string, unknown> = {}) => ({ id: 'a1', type: 'text', content: { title: 'Hi', body: 'Words.', link: { label: '', href: '' } }, layout: { width: 'narrow' }, ...over });

describe('validating a page', () => {
  it('the built-in Home and Maker layouts are valid, strictly', () => {
    for (const doc of [homeDefault(SAMPLE_MAKER), makerDefault(SAMPLE_MAKER)]) {
      const v = validateDoc(doc, SECTION_DEFS, strict);
      expect(v.ok, v.ok ? '' : v.error).toBe(true);
      // Nothing is dropped or changed by the round trip.
      if (v.ok) expect(v.value.sections).toEqual(doc.sections);
    }
  });

  it('refuses unknown section types, repeated ids and too many of a one-per-page section', () => {
    expect(validateDoc({ sections: [{ ...text(), type: 'script' }] }, SECTION_DEFS, loose)).toMatchObject({ ok: false });
    expect(validateDoc({ sections: [text(), text()] }, SECTION_DEFS, loose)).toMatchObject({ ok: false, error: expect.stringMatching(/repeated id/) });
    const card = (id: string) => ({ id, type: 'menuCard', content: {}, layout: {} });
    expect(validateDoc({ sections: [card('m1'), card('m2')] }, SECTION_DEFS, loose)).toMatchObject({ ok: false, error: expect.stringMatching(/only one menu card/) });
    expect(validateDoc({ sections: 'nope' }, SECTION_DEFS, loose).ok).toBe(false);
  });

  it('layout values outside the presets fall back to the default, and unknown keys are dropped', () => {
    const v = validateDoc({ sections: [text({ layout: { width: '9000px', columns: '7', evil: 'x' } })] }, SECTION_DEFS, loose);
    expect(v.ok && v.value.sections[0].layout).toEqual({ width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' });
  });

  it('refuses unsafe links and photos from elsewhere; trims text and enforces lengths', () => {
    expect(validateDoc({ sections: [text({ content: { title: 'x', body: 'y', link: { label: 'Go', href: 'javascript:alert(1)' } } })] }, SECTION_DEFS, loose)).toMatchObject({ ok: false });
    expect(validateDoc({ sections: [text({ content: { title: 'x'.repeat(91), body: 'y' } })] }, SECTION_DEFS, loose)).toMatchObject({ ok: false, error: expect.stringMatching(/too long/) });
    const img = { id: 'i1', type: 'imageText', content: { title: 'T', image: 'https://evil.example/x.svg?y' }, layout: {} };
    expect(validateDoc({ sections: [img] }, SECTION_DEFS, loose).ok).toBe(false);
    const ok = validateDoc({ sections: [text({ content: { title: '  Hello\n there ', body: ' a ' } })] }, SECTION_DEFS, loose);
    expect(ok.ok && ok.value.sections[0].content).toMatchObject({ title: 'Hello there', body: 'a', link: { label: '', href: '' } });
  });

  it('drafts may be unfinished; publishing needs required fields and a link for every button', () => {
    const empty = { sections: [text({ content: { title: '', body: '' } })] };
    expect(validateDoc(empty, SECTION_DEFS, loose).ok).toBe(true);
    expect(validateDoc(empty, SECTION_DEFS, strict)).toMatchObject({ ok: false, error: 'Section 1 (Text): text is empty.' });
    const noHref = { sections: [text({ content: { title: 'T', body: 'B', link: { label: 'Read more', href: '' } } })] };
    expect(validateDoc(noHref, SECTION_DEFS, loose).ok).toBe(true);
    expect(validateDoc(noHref, SECTION_DEFS, strict)).toMatchObject({ ok: false, error: expect.stringMatching(/needs a link/) });
  });

  it('caps the number of sections and list items', () => {
    const many = Array.from({ length: 41 }, (_, i) => text({ id: `s${i}` }));
    expect(validateDoc({ sections: many }, SECTION_DEFS, loose).ok).toBe(false);
    const faq = { id: 'f', type: 'faq', content: { title: 'Q', items: Array.from({ length: 31 }, () => ({ q: 'q', a: 'a' })) }, layout: {} };
    expect(validateDoc({ sections: [faq] }, SECTION_DEFS, loose).ok).toBe(false);
  });
});

describe('rich text', () => {
  it('reads bold, italic, links and line breaks, and splits paragraphs on blank lines', () => {
    expect(paragraphs('One\n\n\nTwo\nlines')).toEqual(['One', 'Two\nlines']);
    expect(parseInline('a **b** *c* [d](/maker)\ne')).toEqual([
      { t: 'text', v: 'a ' },
      { t: 'b', c: [{ t: 'text', v: 'b' }] },
      { t: 'text', v: ' ' },
      { t: 'i', c: [{ t: 'text', v: 'c' }] },
      { t: 'text', v: ' ' },
      { t: 'a', href: '/maker', c: [{ t: 'text', v: 'd' }] },
      { t: 'br' },
      { t: 'text', v: 'e' },
    ]);
  });

  it('leaves unsafe links and stray marks as typed words', () => {
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ t: 'text', v: '[x](javascript:alert(1))' }]);
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([{ t: 'text', v: '<img src=x onerror=alert(1)>' }]);
    expect(parseInline('2 * 3 = 6')).toEqual([{ t: 'text', v: '2 * 3 = 6' }]);
    for (const bad of ['//evil.example', 'http://x.example', 'data:text/html,x', ' javascript:x', 'mailto:']) expect(safeHref(bad), bad).toBeNull();
    for (const good of ['/', '/custom?topic=repair', '#menu', 'https://example.com/a', 'mailto:a@b.co', 'tel:+1 530 555 0100']) expect(safeHref(good), good).not.toBeNull();
    expect(plainText('**Hi** [there](/x)\n\nyou')).toBe('Hi there you');
  });
});

describe('editing helpers', () => {
  it('insert, move, duplicate, remove and set nested values without changing the original', () => {
    const doc = homeDefault(SAMPLE_MAKER);
    const s = ops.newSection(SECTION_DEFS.text);
    const added = ops.insertAfter(doc, 'home-hero', s);
    expect(added.sections[1].id).toBe(s.id);
    expect(doc.sections).toHaveLength(7);
    expect(ops.moveSection(added, 1, 0).sections[0].id).toBe(s.id);
    const dup = ops.duplicateSection(added, s.id);
    expect(dup.doc.sections[2].type).toBe('text');
    expect(dup.id).not.toBe(s.id);
    expect(ops.removeSection(dup.doc, s.id).sections).toHaveLength(8);
    const uses = doc.sections.find((x) => x.id === 'home-uses')!;
    const c = ops.setPath(uses.content, 'items.1.title', 'Custom');
    expect(ops.getPath(c, 'items.1.title')).toBe('Custom');
    expect(ops.getPath(uses.content, 'items.1.title')).toBe('Bespoke pieces');
    expect(ops.getPath(ops.setPath(uses.content, 'items.0.link.label', 'Go'), 'items.0.link')).toEqual({ label: 'Go', href: '/#menu' });
    const hero = ops.setPath({ primary: { label: 'A', href: '/' } }, 'primary.label', 'B');
    expect(hero.primary).toEqual({ label: 'B', href: '/' });
    expect(ops.sectionName(uses, SECTION_DEFS)).toBe('What 4U3D is for');
    expect(ops.sectionName(doc.sections[1], SECTION_DEFS)).toBe('Menu card');
  });

  it('every section type starts out valid enough to save as a draft', () => {
    // Every section a normal page can add (page parts such as the checkout belong to their own pages).
    const doc = { version: 1, sections: Object.values(SECTION_DEFS).filter((d) => !d.scope).map((d) => ops.newSection(d)) };
    const v = validateDoc(doc, SECTION_DEFS, loose);
    expect(v.ok, v.ok ? '' : v.error).toBe(true);
  });
});

describe('drafts, publishing and history', () => {
  it('a page shows its built-in layout until something is published', async () => {
    const db = d1(sqlite);
    expect(await getPageDoc(db, 'maker')).toEqual(makerDefault(SAMPLE_MAKER));
    // The old Maker page settings carry over into the built-in layout.
    sqlite.exec(`UPDATE maker_page SET teaser = 'Made by the owner.' WHERE id = 1`);
    const home = await getPageDoc(db, 'home');
    expect(home.sections.find((s) => s.id === 'home-maker')!.content.body).toBe('Made by the owner.');
  });

  it('4U3D\u2019s built-in Home opens with the workbench picture, then the menu', async () => {
    const db = d1(sqlite);
    const home = await getPageDoc(db, 'home');
    expect(home.sections.slice(0, 3).map((s) => s.type)).toEqual(['scene', 'menuHero', 'menuCard']);
    expect(home.sections[0].content.image).toBe('/templates/scenes/printer-workbench-photo.webp');
    expect(home.sections[1].anchor).toBe('this-season');
    const spots = home.sections[0].content.spots as { link: { href: string } }[];
    expect(spots.map((sp) => sp.link.href)).toEqual(['#this-season', '/custom', '/maker', '/menus', '/custom#form']);
    expect(validateDoc(home, SECTION_DEFS, strict)).toMatchObject({ ok: true });
  });

  it('leaves a Home its owner saved as it was, and other sites without the workbench', async () => {
    const db = d1(sqlite);
    const own = defaultDoc('home', SAMPLE_MAKER);
    await store.saveDraft(db, 'home', own);
    expect((await store.getPageState(db, 'home')).draft).toEqual(own);
    await store.publishDoc(db, 'home', own);
    expect(await getPageDoc(db, 'home')).toEqual(own);
    expect(own.sections[0].type).toBe('menuHero');
    expect(own.sections[0].anchor).toBeUndefined();
  });

  it('a draft does not change the live page; publishing does, and keeps the last 20 versions', async () => {
    const db = d1(sqlite);
    const doc = defaultDoc('maker', SAMPLE_MAKER);
    const edited = { ...doc, sections: doc.sections.slice(1) };
    await store.saveDraft(db, 'maker', edited);
    expect((await store.getPageState(db, 'maker')).draft).toEqual(edited);
    expect(await store.getPublishedDoc(db, 'maker')).toBeNull();
    for (let i = 0; i < 22; i++) await store.publishDoc(db, 'maker', edited);
    const st = await store.getPageState(db, 'maker');
    expect(st.draft).toBeNull();
    expect(st.published).toEqual(edited);
    expect(st.versions).toHaveLength(20);
    expect(await store.getVersion(db, 'maker', st.versions[0].id)).toEqual(edited);
    expect(await getPageDoc(db, 'maker')).toEqual(edited);
    await store.saveDraft(db, 'maker', doc);
    await store.discardDraft(db, 'maker');
    expect((await store.getPageState(db, 'maker')).draft).toBeNull();
  });
});

describe('the admin API', () => {
  const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
  const req = (method: string, body?: unknown) =>
    new Request('http://localhost/api/admin/pages/maker', {
      method,
      headers: { 'Content-Type': 'application/json', origin: 'http://localhost' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it('saves a loose draft, refuses to publish it unfinished, then publishes the fixed page', async () => {
    const doc = makerDefault(SAMPLE_MAKER);
    const unfinished = { ...doc, sections: [{ ...doc.sections[0], content: { ...doc.sections[0].content, title: '' } }] };
    const saved = await route.PUT(req('PUT', { doc: unfinished, revision: null }), ctx('maker'));
    expect(saved.status).toBe(200);
    const revision = ((await saved.json()) as { data: { revision: string } }).data.revision;
    const bad = await route.POST(req('POST', { doc: unfinished, revision }), ctx('maker'));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/heading is empty/);
    expect((await route.POST(req('POST', { doc, revision }), ctx('maker'))).status).toBe(200);
    const got = (await (await route.GET(req('GET'), ctx('maker'))).json()) as { data: { published: unknown; draft: unknown; builtIn: unknown; versions: { id: number }[] } };
    expect(got.data.published).toEqual(doc);
    expect(got.data.draft).toBeNull();
    expect(got.data.builtIn).toEqual(doc);
    const v = await versionRoute.GET(req('GET'), { params: Promise.resolve({ key: 'maker', id: String(got.data.versions[0].id) }) });
    expect(((await v.json()) as { data: unknown }).data).toEqual(doc);
  });

  it('only admins, only from this site, only known pages', async () => {
    const doc = makerDefault(SAMPLE_MAKER);
    expect((await route.PUT(req('PUT', { doc }), ctx('no-such-page'))).status).toBe(404);
    const foreign = new Request('http://localhost/api/admin/pages/maker', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ doc }) });
    expect((await route.POST(foreign, ctx('maker'))).status).toBe(403);
    session = { user: { role: 'customer' } };
    expect((await route.GET(req('GET'), ctx('maker'))).status).toBe(401);
    expect((await route.DELETE(req('DELETE'), ctx('maker'))).status).toBe(401);
  });
});
