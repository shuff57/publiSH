import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { discardDraftIfCurrent, getPageState, publishDocIfCurrent, saveDraft, saveDraftIfCurrent } from '@/lib/builder/store';
import type { PageDoc } from '@/lib/builder/types';

let sqlite: DatabaseSync;
const db = () => d1(sqlite);
const doc = (body: string): PageDoc => ({ version: 1, sections: [{ id: 'a', type: 'text', content: { body }, layout: {} }] });
beforeEach(() => {
  sqlite = openMemoryDb();
  for (const file of readdirSync('migrations').filter(x => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join('migrations', file), 'utf8'));
});

it('rejects a late page save from an older editor and keeps the newer draft', async () => {
  const first = await saveDraftIfCurrent(db(), 'home', doc('First'), null);
  expect(first).toBeTruthy();
  const newer = await saveDraftIfCurrent(db(), 'home', doc('Newer'), first);
  expect(newer).toBeTruthy();
  expect(await saveDraftIfCurrent(db(), 'home', doc('Late'), first)).toBeNull();
  expect((await getPageState(db(), 'home')).draft).toEqual(doc('Newer'));
});

it('blocks stale publish and discard without losing the latest draft, history, or style', async () => {
  const first = await saveDraftIfCurrent(db(), 'home', doc('First'), null);
  const newer = await saveDraftIfCurrent(db(), 'home', doc('Newer'), first);
  expect(await publishDocIfCurrent(db(), 'home', doc('Old'), first, undefined, { palette: 'ivory' })).toBeNull();
  expect(await discardDraftIfCurrent(db(), 'home', first)).toEqual({ ok: false, revision: null });
  const state = await getPageState(db(), 'home');
  expect(state.draft).toEqual(doc('Newer'));
  expect(state.published).toBeNull();
  expect(state.versions).toEqual([]);
  expect(sqlite.prepare('SELECT data FROM site_theme').all()).toEqual([]);
  const published = await publishDocIfCurrent(db(), 'home', doc('Newer'), newer, undefined, { palette: 'ivory' });
  expect(published).toBeTruthy();
  expect((await getPageState(db(), 'home')).published).toEqual(doc('Newer'));
  expect(sqlite.prepare('SELECT data FROM site_theme').all()).toHaveLength(1);
});

it('changes the revision for other writers, and rejects a save after deletion or a change back', async () => {
  const first = await saveDraftIfCurrent(db(), 'home', doc('First'), null);
  await saveDraft(db(), 'home', doc('Other'));
  await saveDraft(db(), 'home', doc('First'));
  expect(await saveDraftIfCurrent(db(), 'home', doc('Stale'), first)).toBeNull();
  const revision = (await getPageState(db(), 'home')).editRevision;
  sqlite.exec("DELETE FROM site_pages WHERE key='home'");
  expect(await saveDraftIfCurrent(db(), 'home', doc('Late'), revision)).toBeNull();
  expect((await getPageState(db(), 'home')).draft).toBeNull();
});

it('writes both menu rows together only for the editor that has the current revision', async () => {
  const { getEditableMenus, saveMenusIfCurrent } = await import('@/lib/site-menus');
  const start = await getEditableMenus(db());
  const first = { ...start, header: [{ label: 'First', href: '/' }], footer: { ...start.footer, tagline: 'First footer' } };
  const second = { ...start, header: [{ label: 'Second', href: '/' }], footer: { ...start.footer, tagline: 'Second footer' } };
  const revision = await saveMenusIfCurrent(db(), second, start.revision);
  expect(revision).toBeTruthy();
  expect(await saveMenusIfCurrent(db(), first, start.revision)).toBeNull();
  expect(await getEditableMenus(db())).toMatchObject({ header: second.header, footer: second.footer, revision });
});

it('invalidates a menu copy when another writer edits or restores the same values', async () => {
  const { getEditableMenus, saveMenusIfCurrent, saveSiteMenus } = await import('@/lib/site-menus');
  const original = await getEditableMenus(db());
  await saveSiteMenus(db(), { ...original, header: [{ label: 'Other', href: '/' }] });
  await saveSiteMenus(db(), original);
  expect(await saveMenusIfCurrent(db(), original, original.revision)).toBeNull();
  expect((await getEditableMenus(db())).header).toEqual(original.header);
});

it('rolls back both menus and the claim if either row cannot be saved', async () => {
  const { getEditableMenus, saveMenusIfCurrent } = await import('@/lib/site-menus');
  const original = await getEditableMenus(db());
  sqlite.exec("CREATE TRIGGER fail_footer BEFORE INSERT ON site_menus WHEN NEW.key = 'footer' BEGIN SELECT RAISE(ABORT, 'failed'); END");
  await expect(saveMenusIfCurrent(db(), { ...original, header: [{ label: 'Changed', href: '/' }] }, original.revision)).rejects.toThrow('failed');
  expect(await getEditableMenus(db())).toEqual(original);
  expect(sqlite.prepare('SELECT claim FROM site_menu_revision WHERE id = 1').all()).toEqual([{ claim: null }]);
});

it('upgrades existing page and menu data without changing what was saved', async () => {
  const old = openMemoryDb();
  for (const file of readdirSync('migrations').filter(x => x.endsWith('.sql') && x != '0138_editor_revisions.sql').sort()) old.exec(readFileSync(path.join('migrations', file), 'utf8'));
  old.exec(`INSERT INTO site_pages (key, draft) VALUES ('home', '{"version":1,"sections":[]}');
    INSERT INTO site_menus (key, data) VALUES ('header', '{"items":[{"label":"Home","href":"/"}]}');`);
  old.exec(readFileSync('migrations/0138_editor_revisions.sql', 'utf8'));
  const row = old.prepare("SELECT draft, edit_revision FROM site_pages WHERE key='home'").all()[0];
  expect(row.draft).toBe('{"version":1,"sections":[]}');
  expect(row.edit_revision).toBeTruthy();
  expect(old.prepare("SELECT data FROM site_menus WHERE key='header'").all()[0].data).toContain('Home');
  expect(old.prepare('SELECT revision FROM site_menu_revision WHERE id=1').all()[0].revision).toBeTruthy();
  old.close();
});
