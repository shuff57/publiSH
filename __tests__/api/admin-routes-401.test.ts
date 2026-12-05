/// <reference types="vite/client" />
import { describe, it, expect, vi } from 'vitest';
import { openMemoryDb, d1 } from '../helpers/sqlite-d1';

const sqlite = openMemoryDb();
let session: unknown = null;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

// Every route under app/api/admin, discovered from disk so a new route cannot skip the check.
const modules: Record<string, () => Promise<unknown>> = import.meta.glob('../../app/api/admin/**/route.ts');
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const params = { params: Promise.resolve({ id: '1', reviewId: '1' }) };

describe('every /api/admin route answers 401 without an admin', () => {
  it('finds the admin routes', () => {
    expect(Object.keys(modules).length).toBeGreaterThanOrEqual(12); // 3D4U: pieces, menus, order, settings, upload, orders, privacy
  });

  for (const [file, load] of Object.entries(modules)) {
    const name = file.replace('../../app/api/admin/', '').replace('/route.ts', '');
    it(name, async () => {
      const mod = (await load()) as Record<string, unknown>;
      const handlers = METHODS.filter((m) => typeof mod[m] === 'function');
      expect(handlers.length).toBeGreaterThan(0);
      for (const sessionValue of [null, { user: { role: 'customer' } }]) {
        session = sessionValue;
        for (const m of handlers) {
          const req = new Request('http://x/api/admin', { method: m, body: m === 'GET' ? undefined : '{}' });
          const res = await (mod[m] as (r: Request, c: unknown) => Promise<Response>)(req, params);
          expect(res.status, `${m} ${name}`).toBe(401);
        }
      }
    });
  }
});
