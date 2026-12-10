// The page list behind "Download my website" (app/api/admin/export/pages): owner only, the same public
// addresses the sitemap would list, but whether or not the site is live yet.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { GET } = await import('@/app/api/admin/export/pages/route');
const { setSiteKey } = await import('@/lib/site');
const { exportPaths } = await import('@/lib/static-export');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  setSiteKey('3d4u');
});

describe('the page list', () => {
  it('is for the owner only', async () => {
    session = null;
    expect((await GET()).status).toBe(401);
    session = { user: { role: 'customer' } };
    expect((await GET()).status).toBe(401);
  });

  it('lists the public pages, before the site is live, and is never cached', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { siteName: string; key: string; paths: string[] };
    expect(body).toMatchObject({ key: '3d4u', siteName: '4U3D' });
    expect(body.paths).toEqual(expect.arrayContaining(['/', '/maker', '/menus', '/custom']));
    // The copy itself leaves the policy pages out.
    const { paths, leftOut } = exportPaths(body.paths);
    expect(paths).not.toContain('/privacy');
    expect(leftOut).toContain('/privacy');
  });
});
