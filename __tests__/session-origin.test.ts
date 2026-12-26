// Writes that ride on a signed-in session take only the sign-in address as their Origin (lib/same-origin.ts
// isSessionOrigin): a site served at a domain on publiSH's own zone (lefthanddev.com) is the same site as that address,
// so the session cookie rides along on a request from any page there (#76 review, MEDIUM). Visitors' forms still take
// the public domain. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin', email: 'admin@example.com' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { isSameOrigin, isSessionOrigin } = await import('@/lib/same-origin');
const { setSiteDomain } = await import('@/lib/site-domain');
const { setSiteKey } = await import('@/lib/site');
const siteCss = await import('@/app/api/admin/site-css/route');
const refund = await import('@/app/api/admin/orders/[id]/refund/route');
const deleteData = await import('@/app/api/admin/privacy-requests/[id]/delete-data/route');
const privacyRequests = await import('@/app/api/admin/privacy-requests/route');
const order = await import('@/app/api/admin/orders/[id]/route');
const privacyRequest = await import('@/app/api/admin/privacy-requests/[id]/route');
const newsletter = await import('@/app/api/newsletter/route');
const accountDelete = await import('@/app/api/account/delete/route');

const HOME = 'https://testpilot.lefthanddev.com';
const APEX = 'https://lefthanddev.com';
const req = (url: string, origin: string | null, method = 'POST', body: unknown = {}, fetchSite?: string) =>
  new Request(url, { method, headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), ...(fetchSite ? { 'sec-fetch-site': fetchSite } : {}) }, body: JSON.stringify(body) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { id: '1', role: 'admin', email: 'admin@example.com' } };
  process.env.AUTH_URL = HOME;
  process.env.NEXT_PUBLIC_SITE_URL = APEX;
  setSiteDomain('lefthanddev.com');
  setSiteKey('4u3d');
});
afterEach(() => {
  setSiteDomain(null);
  for (const k of ['AUTH_URL', 'NEXT_PUBLIC_SITE_URL']) delete process.env[k];
});

describe('which pages may write', () => {
  it('a session write: only the sign-in address (or a local run), never the public domain on the same site', () => {
    expect(isSessionOrigin(req(`${HOME}/api/admin/x`, HOME))).toBe(true);
    expect(isSessionOrigin(req(`${HOME}/api/admin/x`, 'http://localhost:3000'))).toBe(true);
    for (const o of [APEX, 'https://www.lefthanddev.com', 'https://other.lefthanddev.com', 'https://evil.example', 'null']) {
      expect(isSessionOrigin(req(`${HOME}/api/admin/x`, o)), o).toBe(false);
    }
    // Without an Origin, only what the browser itself calls same-origin (a request from the apex is same-site).
    expect(isSessionOrigin(req(`${HOME}/api/admin/x`, null, 'POST', {}, 'same-origin'))).toBe(true);
    expect(isSessionOrigin(req(`${HOME}/api/admin/x`, null, 'POST', {}, 'same-site'))).toBe(false);
    expect(isSessionOrigin(req(`${HOME}/api/admin/x`, null))).toBe(false);
  });

  it('localhost only outside production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      for (const o of ['http://localhost:3000', 'http://x.localhost']) expect(isSessionOrigin(req(`${HOME}/api/admin/x`, o)), o).toBe(false);
      expect(isSessionOrigin(req(`${HOME}/api/admin/x`, HOME))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('without AUTH_URL: the site’s own address, and only while no domain is in use', () => {
    delete process.env.AUTH_URL;
    process.env.NEXT_PUBLIC_SITE_URL = HOME;
    setSiteDomain(null);
    expect(isSessionOrigin(req(`${HOME}/x`, HOME))).toBe(true);
    process.env.NEXT_PUBLIC_SITE_URL = APEX;
    setSiteDomain('lefthanddev.com');
    expect(isSessionOrigin(req(`${HOME}/x`, APEX))).toBe(false);
  });

  it('a visitor’s form (newsletter, booking, checkout) still takes the public domain', () => {
    expect(isSameOrigin(req(`${APEX}/api/newsletter`, APEX))).toBe(true);
    expect(isSameOrigin(req(`${APEX}/api/newsletter`, HOME))).toBe(true);
    expect(isSameOrigin(req(`${APEX}/api/newsletter`, 'https://evil.example'))).toBe(false);
  });
});

describe('the routes', () => {
  it('an admin write from the public domain is refused (403), from the admin’s address it goes through', async () => {
    expect((await siteCss.PUT(req(`${HOME}/api/admin/site-css`, APEX, 'PUT', { css: 'a{color:red}' }))).status).toBe(403);
    expect((await siteCss.PUT(req(`${HOME}/api/admin/site-css`, HOME, 'PUT', { css: 'a{color:red}' }))).status).toBe(200);
  });

  it('the admin writes that had only the session now check the Origin too (orders, refunds, privacy requests)', async () => {
    const params = Promise.resolve({ id: '1' });
    expect((await refund.POST(req(`${HOME}/api/admin/orders/1/refund`, APEX), { params })).status).toBe(403);
    expect((await deleteData.POST(req(`${HOME}/api/admin/privacy-requests/1/delete-data`, APEX), { params })).status).toBe(403);
    expect((await privacyRequests.POST(req(`${HOME}/api/admin/privacy-requests`, APEX, 'POST', { email: 'a@example.com', kind: 'access' }))).status).toBe(403);
    expect((await order.PATCH(req(`${HOME}/api/admin/orders/1`, APEX, 'PATCH', { status: 'shipped' }), { params })).status).toBe(403);
    expect((await privacyRequest.PATCH(req(`${HOME}/api/admin/privacy-requests/1`, APEX, 'PATCH', {}), { params })).status).toBe(403);
    // From the admin's own address they get past the Origin (and on to their own answers).
    expect((await refund.POST(req(`${HOME}/api/admin/orders/1/refund`, HOME), { params })).status).not.toBe(403);
    expect((await privacyRequests.POST(req(`${HOME}/api/admin/privacy-requests`, HOME, 'POST', { email: 'a@example.com', kind: 'access' }))).status).not.toBe(403);
    expect((await order.PATCH(req(`${HOME}/api/admin/orders/1`, HOME, 'PATCH', { status: 'shipped' }), { params })).status).not.toBe(403);
    expect((await privacyRequest.PATCH(req(`${HOME}/api/admin/privacy-requests/1`, HOME, 'PATCH', {}), { params })).status).not.toBe(403);
    expect((await deleteData.POST(req(`${HOME}/api/admin/privacy-requests/1/delete-data`, HOME), { params })).status).not.toBe(403);
  });

  it('a customer deleting their own account: only from the sign-in address', async () => {
    expect((await accountDelete.POST(req(`${HOME}/api/account/delete`, APEX, 'POST', { confirmEmail: 'a@example.com' }))).status).toBe(403);
    // From the sign-in address it gets past the Origin (an admin session has no customer record: 401).
    expect((await accountDelete.POST(req(`${HOME}/api/account/delete`, HOME, 'POST', { confirmEmail: 'a@example.com' }))).status).toBe(401);
  });

  it('no admin or account route falls back to the visitor check', () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name === 'route.ts') files.push(f);
      }
    };
    for (const d of ['app/api/admin', 'app/api/account']) walk(path.join(process.cwd(), d));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => /isSameOrigin/.test(readFileSync(f, 'utf8'))).map((f) => path.relative(process.cwd(), f))).toEqual([]);
  });

  it('a visitor’s form posted from the public domain is not refused for its Origin', async () => {
    const res = await newsletter.POST(req(`${APEX}/api/newsletter`, APEX, 'POST', { email: 'reader@example.com' }));
    expect(res.status).not.toBe(403);
  });
});
