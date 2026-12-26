import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openMemoryDb, d1 } from '../helpers/sqlite-d1';
import { GET, PUT, DELETE } from '@/app/api/admin/product-backups/route';

const db = openMemoryDb();
db.exec('CREATE TABLE admin_users(id INTEGER PRIMARY KEY); INSERT INTO admin_users VALUES(1),(2);');
db.exec(readFileSync('migrations/0135_admin_product_backups.sql', 'utf8'));
let admin = '1';
vi.mock('@/lib/db', () => ({ getD1: () => d1(db) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { id: admin, role: 'admin' } }) }));
beforeEach(() => { admin = '1'; db.exec('DELETE FROM admin_product_backups'); });

afterEach(() => vi.unstubAllEnvs());

const id = crypto.randomUUID();
const payload = 'A'.repeat(80);
const url = 'http://localhost/api/admin/product-backups';
const put = (body: unknown, origin = 'http://localhost') =>
  PUT(new Request(url, { method: 'PUT', headers: { origin }, body: JSON.stringify(body) }));
const remove = () => DELETE(new Request(url + '?id=' + id, { method: 'DELETE', headers: { origin: 'http://localhost' } }));
const list = async () => (await (await GET()).json() as { data: unknown[] }).data;

it('limits reads and removal to the signed-in shop admin', async () => {
  expect((await put({ id, payload })).ok).toBe(true);
  admin = '2';
  expect(await list()).toEqual([]);
  await remove();
  admin = '1';
  expect(await list()).toEqual([expect.objectContaining({ id, payload })]);
  await remove();
  expect(await list()).toEqual([]);
});

it('rejects cross-origin requests, invalid copies and the shared support login', async () => {
  expect((await put({ id, payload }, 'https://example.invalid')).status).toBe(403);
  expect((await put({ id, payload: 'plain text' })).status).toBe(400);
  expect((await put({ id, payload: 'A'.repeat(96001) })).status).toBe(400);
  expect(await list()).toEqual([]);
  admin = '0';
  expect((await GET()).status).toBe(403);
  expect((await put({ id, payload })).status).toBe(403);
});

it('accepts writes from the sign-in host and rejects the public site origin', async () => {
  vi.stubEnv('AUTH_URL', 'https://admin.example.com');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://shop.example.com');
  expect((await put({ id, payload }, 'https://shop.example.com')).status).toBe(403);
  expect((await put({ id, payload }, 'https://admin.example.com')).ok).toBe(true);
});

it('updates the same private copy and accepts a lost receipt without a second insert', async () => {
  await put({ id, payload });
  const update = { id, previous: payload, payload: 'B'.repeat(80) };
  expect((await put(update)).ok).toBe(true);
  expect((await put(update)).ok).toBe(true);
  expect(await list()).toEqual([expect.objectContaining({ id, payload: update.payload })]);
});

it('never replaces a newer private copy or recreates one removed on another device', async () => {
  await put({ id, payload });
  const update = { id, previous: payload, payload: 'B'.repeat(80) };
  await put(update);
  expect((await put({ ...update, payload: 'C'.repeat(80) })).status).toBe(409);
  expect(await list()).toEqual([expect.objectContaining({ id, payload: update.payload })]);
  await remove();
  expect((await put(update)).status).toBe(409);
  expect(await list()).toEqual([]);
});

it('rejects an update from another account even with a matching previous version', async () => {
  await put({ id, payload });
  admin = '2';
  expect((await put({ id, previous: payload, payload: 'D'.repeat(80) })).status).toBe(409);
  expect(await list()).toEqual([]);
  admin = '1';
  expect(await list()).toEqual([expect.objectContaining({ id, payload })]);
});

it('accepts retries at capacity without overwriting a different copy', async () => {
  await put({ id, payload });
  for (let i = 1; i < 12; i++) await put({ id: crypto.randomUUID(), payload });
  expect((await put({ id, payload })).ok).toBe(true);
  expect((await put({ id, payload: 'B'.repeat(80) })).status).toBe(409);
  expect((await put({ id: crypto.randomUUID(), payload })).status).toBe(409);
  expect(await list()).toHaveLength(12);
});
