import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { makerDefault } from '@/components/site-sections/defaults';
import { SAMPLE_MAKER } from '@/lib/maker';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/indexnow', () => ({ pingIndexNow: async () => {} }));
const pages = await import('@/app/api/admin/pages/[key]/route');
const menus = await import('@/app/api/admin/site-menus/route');
const request = (method: string, body?: unknown) => new Request('http://localhost/api/admin/pages/maker', {
  method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = { params: Promise.resolve({ key: 'maker' }) };
const data = async (response: Response) => (await response.json()) as { data: Record<string, unknown>; error?: string };
beforeEach(() => {
  sqlite = openMemoryDb();
  for (const file of readdirSync('migrations').filter(x => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join('migrations', file), 'utf8'));
});

it('rejects a late save, publish and discard from an older page editor', async () => {
  const doc = makerDefault(SAMPLE_MAKER);
  const initial = await data(await pages.GET(request('GET'), ctx));
  const save = await pages.PUT(request('PUT', { doc, revision: initial.data.editRevision }), ctx);
  expect(save.status).toBe(200);
  const revision = (await data(save)).data.revision;
  const stale = await pages.PUT(request('PUT', { doc, revision: initial.data.editRevision }), ctx);
  expect(stale.status).toBe(409);
  expect((await data(stale)).error).toMatch(/edits are still here/i);
  expect((await pages.POST(request('POST', { doc, revision: initial.data.editRevision }), ctx)).status).toBe(409);
  expect((await pages.DELETE(request('DELETE', { revision: initial.data.editRevision }), ctx)).status).toBe(409);
  expect((await pages.POST(request('POST', { doc, revision }), ctx)).status).toBe(200);
});

it('rejects stale menu edits and stale preview moves without changing either menu', async () => {
  const initial = (await data(await menus.GET())).data;
  const first = { ...initial, header: [{ label: 'Home', href: '/' }], footer: { heading: 'Links', items: [], tagline: 'Latest' } };
  expect((await menus.PUT(request('PUT', first))).status).toBe(200);
  const conflict = await menus.PUT(request('PUT', { ...first, footer: { heading: 'Links', items: [], tagline: 'Old' } }));
  expect(conflict.status).toBe(409);
  expect((await data(conflict)).error).toMatch(/edits are still here/i);
  expect((await menus.PATCH(request('PATCH', { revision: initial.revision, move: { from: 0, to: 0 } }))).status).toBe(409);
  expect((await data(await menus.GET())).data).toMatchObject({ header: first.header, footer: first.footer });
});
