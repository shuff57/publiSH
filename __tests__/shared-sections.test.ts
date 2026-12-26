// Shared sections (lib/builder/shared.ts, lib/shared-sections.ts): a page keeps only the link; visitors see
// the shared section's published words on every page at once; its draft and Publish are its own, and a
// page's Publish never changes it; deleting it leaves every page a copy of its own.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import type { PageDoc, Section } from '@/lib/builder/types';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/indexnow', () => ({ pingIndexNow: async () => {} }));

const sh = await import('@/lib/builder/shared');
const { validateDoc } = await import('@/lib/builder/validate');
const { duplicateSection } = await import('@/lib/builder/ops');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const store = await import('@/lib/builder/store');
const shared = await import('@/lib/shared-sections');
const { liveDoc } = await import('@/lib/site-pages');
const sharedRoute = await import('@/app/api/admin/shared/route');
const oneRoute = await import('@/app/api/admin/shared/[id]/route');
const pageRoute = await import('@/app/api/admin/pages/[key]/route');

const db = () => d1(sqlite);
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const n of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, n), 'utf8'));
});

const text = (id: string, body: string, extra: Partial<Section> = {}): Section => ({ id, type: 'text', content: { title: 'Book a lesson', body, link: { label: '', href: '' } }, layout: { width: 'narrow', align: 'left', textSize: 'M', tone: 'plain', spacing: 'M' }, ...extra });
const doc = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const call = (method: string, url: string, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (await r.json()) as { success: boolean; error?: string; data: Record<string, unknown> };
const pageCtx = (key: string) => ({ params: Promise.resolve({ key }) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

async function makeShared(body = 'Wednesdays at 6.') {
  const r = await sharedRoute.POST(call('POST', '/api/admin/shared', { name: ' Book  a lesson ', type: 'text', body: sh.bodyOf(text('x', body)) }));
  const j = await json(r);
  expect(j.success).toBe(true);
  return j.data.id as string;
}

/** Publishes a page the way the editor does: with the shared sections' words in. */
async function publishPage(key: string, d: PageDoc) {
  const r = await pageRoute.POST(call('POST', `/api/admin/pages/${key}`, { doc: d, revision: (await store.getPageState(db(), key)).editRevision }), pageCtx(key));
  expect((await json(r)).success).toBe(true);
}

const bodyText = async (key: string) => {
  const live = await liveDoc(db(), (await store.getPublishedDoc(db(), key))!);
  return live.sections.map((s) => s.content.body);
};

describe('a page keeps only the link', () => {
  it('saves { id, type, shared, hidden } and checks nothing else; each shared section once a page', () => {
    const v = validateDoc(doc(text('a', '', { shared: 'sh-abcdef12', hidden: true, show: { from: 'nonsense' } })), SECTION_DEFS, { strict: true });
    expect(v).toEqual({ ok: true, value: { version: expect.any(Number), sections: [{ id: 'a', type: 'text', shared: 'sh-abcdef12', hidden: true, content: {}, layout: {} }] } });
    expect(validateDoc(doc(text('a', 'x', { shared: 'sh-abcdef12' }), text('b', 'y', { shared: 'sh-abcdef12' })), SECTION_DEFS, { strict: false })).toMatchObject({ ok: false, error: expect.stringMatching(/only once/) });
    expect(validateDoc(doc(text('a', 'x', { shared: '../x' })), SECTION_DEFS, { strict: false })).toMatchObject({ ok: false });
  });

  it('puts bodies back, leaves out a link to one that is gone, and a copy made by Duplicate is the page’s own', () => {
    const d = doc(text('a', 'own'), { id: 'b', type: 'text', shared: 'sh-abcdef12', content: {}, layout: {} }, { id: 'c', type: 'text', shared: 'sh-gone0000', content: {}, layout: {} });
    const out = sh.resolveShared(d, { 'sh-abcdef12': { type: 'text', body: sh.bodyOf(text('z', 'shared words')) } });
    expect(out.sections.map((s) => [s.id, s.content.body ?? null])).toEqual([['a', 'own'], ['b', 'shared words']]);
    expect(sh.stripShared(out).sections[1]).toEqual({ id: 'b', type: 'text', shared: 'sh-abcdef12', content: {}, layout: {} });
    const dup = duplicateSection(out, 'b');
    expect(dup.doc.sections[2].shared).toBeUndefined();
    expect(dup.doc.sections[2].content.body).toBe('shared words');
  });

  it('only sections any page may have can be shared, and what is shared is checked', () => {
    expect(sh.validateBody('pieceMain', {}, SECTION_DEFS, { strict: false })).toMatchObject({ ok: false });
    expect(sh.validateBody('text', sh.bodyOf(text('x', '')), SECTION_DEFS, { strict: true })).toMatchObject({ ok: false });
    expect(sh.validateBody('text', sh.bodyOf(text('x', 'Hi')), SECTION_DEFS, { strict: true })).toMatchObject({ ok: true });
  });
});

describe('going live', () => {
  it('does not erase a newer shared draft when publication races another save', async () => {
    const id = await makeShared();
    const before = (await shared.getShared(db(), id))!;
    const newer = sh.bodyOf(text('x', 'Newer draft'));
    await shared.saveSharedDraft(db(), id, newer);
    expect(await shared.publishShared(db(), id, before.published, before)).toBe(false);
    expect((await shared.getShared(db(), id))?.draft).toEqual(newer);
    const current = (await shared.getShared(db(), id))!;
    expect(await shared.publishShared(db(), id, newer, current)).toBe(true);
  });
  it('its own Publish changes every published page at once; a page’s Publish never changes it', async () => {
    const id = await makeShared('Wednesdays at 6.');
    const { rows } = await shared.sharedRows(db());
    expect(rows[0]).toMatchObject({ id, name: 'Book a lesson', type: 'text', draft: null });

    await publishPage('home', doc(text('h1', 'Welcome'), text('h2', 'Wednesdays at 6.', { shared: id })));
    await publishPage('maker', doc(text('m1', 'Wednesdays at 6.', { shared: id })));
    // Stored as the link only.
    expect((await store.getPublishedDoc(db(), 'home'))!.sections[1]).toEqual({ id: 'h2', type: 'text', shared: id, content: {}, layout: {} });
    expect(await bodyText('home')).toEqual(['Welcome', 'Wednesdays at 6.']);

    // Edited from the maker page: a draft only, nobody sees it yet.
    const changed = sh.bodyOf(text('x', 'Thursdays at 7.'));
    expect(await json(await oneRoute.PUT(call('PUT', `/api/admin/shared/${id}`, { body: changed }), idCtx(id)))).toMatchObject({ success: true, data: { hasDraft: true } });
    expect(await bodyText('home')).toEqual(['Welcome', 'Wednesdays at 6.']);
    // The editor sees the draft.
    expect((await shared.sharedForEditor(db(), await store.getPublishedDoc(db(), 'home')))!.sections[1].content.body).toBe('Thursdays at 7.');

    // Home's own Publish, with the draft words in its editor, leaves the shared section alone.
    await publishPage('home', doc(text('h1', 'Welcome back'), text('h2', 'Thursdays at 7.', { shared: id })));
    expect(await bodyText('home')).toEqual(['Welcome back', 'Wednesdays at 6.']);

    // Its own Publish: both pages at once.
    expect((await json(await oneRoute.POST(call('POST', `/api/admin/shared/${id}`, {}), idCtx(id)))).success).toBe(true);
    expect(await bodyText('home')).toEqual(['Welcome back', 'Thursdays at 7.']);
    expect(await bodyText('maker')).toEqual(['Thursdays at 7.']);
    expect((await shared.sharedRows(db())).rows[0].draft).toBeNull();
  });

  it('saving the draft back to what is live leaves no draft; Publish refuses an empty required field', async () => {
    const id = await makeShared('Wednesdays at 6.');
    const same = sh.bodyOf(text('x', 'Wednesdays at 6.'));
    expect((await json(await oneRoute.PUT(call('PUT', `/api/admin/shared/${id}`, { body: same }), idCtx(id)))).data).toEqual({ hasDraft: false });
    await oneRoute.PUT(call('PUT', `/api/admin/shared/${id}`, { body: sh.bodyOf(text('x', '')) }), idCtx(id));
    const r = await oneRoute.POST(call('POST', `/api/admin/shared/${id}`, {}), idCtx(id));
    expect(r.status).toBe(400);
    expect((await json(r)).error).toMatch(/^“Book a lesson”: [^(]/);
  });

  it('lists where it is used: live pages, and drafts whose live page does not use it yet', async () => {
    const id = await makeShared();
    await publishPage('home', doc(text('h', 'x', { shared: id })));
    await store.saveDraft(db(), 'maker', doc({ id: 'm', type: 'text', shared: id, content: {}, layout: {} }));
    const { items } = await shared.listShared(db());
    expect(items[0].usage).toEqual({ live: ['Home'], draft: ['The maker'] });
  });
});

describe('Ask AI and other tabs', () => {
  it('a page back from Ask AI gets its shared sections’ words from the editor, where they now sit', () => {
    const before = doc(text('a', 'own'), text('b', 'Shared words', { shared: 'sh-abcdef12' }));
    const fromAi = doc({ id: 'b', type: 'text', shared: 'sh-abcdef12', hidden: true, content: {}, layout: {} }, text('a', 'friendlier own'), { id: 'z', type: 'text', shared: 'sh-unknown00', content: {}, layout: {} });
    const out = sh.restoreShared(fromAi, before);
    expect(out.sections.map((s) => [s.id, s.content.body, s.hidden ?? false])).toEqual([['b', 'Shared words', true], ['a', 'friendlier own', false]]);
  });

  it('its Publish puts live the draft saved last, whichever editor saved it', async () => {
    const id = await makeShared('Wednesdays at 6.');
    await publishPage('home', doc(text('h', 'x', { shared: id })));
    await oneRoute.PUT(call('PUT', `/api/admin/shared/${id}`, { body: sh.bodyOf(text('x', 'From the maker tab')) }), idCtx(id));
    await oneRoute.POST(call('POST', `/api/admin/shared/${id}`, { body: sh.bodyOf(text('x', 'Stale words')) }), idCtx(id));
    expect(await bodyText('home')).toEqual(['From the maker tab']);
  });

  it('saving the draft of one deleted meanwhile says it is gone', async () => {
    const id = await makeShared();
    sqlite.exec(`DELETE FROM shared_sections WHERE id = '${id}'`);
    expect((await oneRoute.PUT(call('PUT', `/api/admin/shared/${id}`, { body: sh.bodyOf(text('x', 'y')) }), idCtx(id))).status).toBe(404);
  });

  it('a read that fails for any other reason stops the editor rather than losing the links', async () => {
    const broken = { prepare: () => ({ all: async () => { throw new Error('D1 busy'); } }) } as unknown as D1Database;
    await expect(shared.sharedForEditor(broken, doc(text('h', 'x', { shared: 'sh-abcdef12' })))).rejects.toThrow('D1 busy');
  });
});

describe('when a shared section is gone', () => {
  it('Delete leaves every page a copy of its own: live ones with what visitors saw, drafts with the draft', async () => {
    const id = await makeShared('Wednesdays at 6.');
    await publishPage('home', doc(text('h', 'Wednesdays at 6.', { shared: id })));
    await store.saveDraft(db(), 'home', doc({ id: 'h', type: 'text', shared: id, hidden: true, content: {}, layout: {} }));
    await oneRoute.PUT(call('PUT', `/api/admin/shared/${id}`, { body: sh.bodyOf(text('x', 'Draft words')) }), idCtx(id));
    expect((await json(await oneRoute.DELETE(call('DELETE', `/api/admin/shared/${id}`), idCtx(id)))).success).toBe(true);
    const state = await store.getPageState(db(), 'home');
    expect(state.published!.sections[0]).toMatchObject({ id: 'h', type: 'text', content: { body: 'Wednesdays at 6.' } });
    expect(state.published!.sections[0].shared).toBeUndefined();
    expect(state.draft!.sections[0]).toMatchObject({ id: 'h', hidden: true, content: { body: 'Draft words' } });
    expect(await bodyText('home')).toEqual(['Wednesdays at 6.']);
  });

  it('a page saved with a link to one deleted meanwhile keeps the words it had as its own section', async () => {
    const r = await pageRoute.PUT(call('PUT', '/api/admin/pages/home', { doc: doc(text('h', 'Kept words', { shared: 'sh-deleted00' })), revision: (await store.getPageState(db(), 'home')).editRevision }), pageCtx('home'));
    expect(r.status).toBe(200);
    expect((await store.getPageState(db(), 'home')).draft!.sections[0]).toMatchObject({ id: 'h', content: { body: 'Kept words' } });
    expect((await store.getPageState(db(), 'home')).draft!.sections[0].shared).toBeUndefined();
  });

  it('a site without the table shows pages as before, and making one asks for the update', async () => {
    sqlite.exec('DROP TABLE shared_sections');
    expect(await shared.listShared(db())).toMatchObject({ ready: false, items: [] });
    const r = await sharedRoute.POST(call('POST', '/api/admin/shared', { name: 'X', type: 'text', body: sh.bodyOf(text('x', 'Hi')) }));
    expect(r.status).toBe(409);
    const page = doc(text('a', 'own'));
    expect(await liveDoc(db(), page)).toEqual(page);
  });
});

describe('ids that name what every object has', () => {
  it('are never a section’s id', () => {
    for (const id of ['__proto__', 'constructor', 'prototype'])
      expect(validateDoc(doc(text(id, 'x')), SECTION_DEFS, { strict: false }), id).toMatchObject({ ok: false, error: expect.stringMatching(/missing or repeated id/) });
    expect(validateDoc(doc(text('constructorish', 'x'), text('proto', 'y')), SECTION_DEFS, { strict: false }).ok).toBe(true);
  });

  it('a stored page that skipped the checks can’t read an inherited "shared section"', () => {
    const bodies = { 'sh-abcdef12': { type: 'text', body: { content: { title: 'T', body: 'Shared words', link: { label: '', href: '' } }, layout: {} } } } as never;
    const stored = doc({ id: 'a', type: 'text', shared: 'constructor', content: {}, layout: {} }, { id: 'b', type: 'text', shared: 'toString', content: {}, layout: {} }, { id: 'c', type: 'text', shared: 'sh-abcdef12', content: {}, layout: {} });
    const out = sh.resolveShared(stored, bodies, 'drop');
    expect(out.sections.map((s) => s.id)).toEqual(['c']);
    expect(out.sections[0].content).toMatchObject({ body: 'Shared words' });
    // Only a shared-section id is looked up, even when the object has that name as its own key.
    const own = Object.fromEntries([['constructor', (bodies as Record<string, unknown>)['sh-abcdef12']]]) as never;
    expect(sh.resolveShared(doc({ id: 'a', type: 'text', shared: 'constructor', content: {}, layout: {} }), own, 'drop').sections).toEqual([]);
    // A body only on the prototype is never used.
    const inherited = Object.create({ 'sh-abcdef12': (bodies as Record<string, unknown>)['sh-abcdef12'] });
    expect(sh.resolveShared(doc({ id: 'c', type: 'text', shared: 'sh-abcdef12', content: {}, layout: {} }), inherited, 'drop').sections).toEqual([]);
  });

  it('a shared-section row whose id isn’t a shared-section id is never read, and sets nothing on any object', async () => {
    const body = JSON.stringify({ content: { title: 'T', body: 'From the row', link: { label: '', href: '' } }, layout: {} });
    for (const id of ['__proto__', 'constructor', 'sh-abcdef12']) sqlite.prepare('INSERT INTO shared_sections (id, name, type, published) VALUES (?, ?, ?, ?)').all(id, id, 'text', body);
    const visitors = await shared.sharedForVisitors(d1(sqlite), doc({ id: 'c', type: 'text', shared: 'sh-abcdef12', content: {}, layout: {} }, { id: 'x', type: 'text', shared: 'constructor', content: {}, layout: {} }));
    expect(visitors.sections.map((s) => s.id)).toEqual(['c']);
    const editor = await shared.sharedForEditor(d1(sqlite), doc({ id: 'c', type: 'text', shared: 'sh-abcdef12', content: {}, layout: {} }, { id: 'x', type: 'text', shared: '__proto__', content: {}, layout: {} }));
    expect(editor.sections.map((s) => s.id)).toEqual(['c']);
    expect(({} as Record<string, unknown>).type).toBeUndefined();
    expect(({} as Record<string, unknown>).body).toBeUndefined();
  });
});
