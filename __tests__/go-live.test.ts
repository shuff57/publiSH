// The Go Live switch: which paths the Worker gates, the offline redirect and admin bypass, and the
// payment checks that must pass before the shop can go live.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { gateResponse, isGatedPath, resetGateCache, shopIsLive } from '@/lib/shop-gate';
import { getShopStatus, goLiveProblems, setShopStatus } from '@/lib/go-live';

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  db = d1(sqlite);
  resetGateCache();
});
afterEach(() => vi.unstubAllEnvs());

const req = (p: string, cookie = '', method = 'GET') => new Request(`https://4u3d.test${p}`, { method, headers: cookie ? { cookie } : {} });

describe('gated paths', () => {
  it('gates shop pages only', () => {
    for (const p of ['/', '/menus', '/piece/star', '/maker', '/cart', '/checkout', '/signup', '/classes', '/classes/passes', '/classes/wheel']) expect(isGatedPath(p), p).toBe(true);
    // A class pass already bought (realistic tokens: <id>.<32 hex>, which the static-file rule never matches).
    for (const p of ['/pass/7.0123456789abcdef0123456789abcdef', '/classes/passes/thanks/7.0123456789abcdef0123456789abcdef', '/classes/passes/lost', '/booking/abc'])
      expect(isGatedPath(p), p).toBe(false);
    for (const p of ['/admin', '/admin/settings', '/login', '/custom', '/offline', '/privacy', '/orders/12', '/checkout/success/3',
      '/api/checkout/session', '/api/stripe/webhook', '/_next/static/x.js', '/favicon.ico', '/icon.svg', '/brand/4u3d-wordmark.svg', '/robots.txt'])
      expect(isGatedPath(p), p).toBe(false);
    expect(isGatedPath('/administrator')).toBe(true); // a prefix match needs a path boundary
  });
});

describe('the gate', () => {
  const noSession = async () => null;

  it('a new database starts offline and redirects shop pages to /offline', async () => {
    expect((await getShopStatus(db)).live).toBe(false);
    const res = await gateResponse(req('/piece/star?x=1'), db, noSession);
    expect(res?.status).toBe(307);
    expect(res?.headers.get('Location')).toBe('https://4u3d.test/offline');
    expect(await gateResponse(req('/custom'), db, noSession)).toBeNull();
    expect(await gateResponse(req('/', '', 'POST'), db, noSession)).toBeNull();
  });

  it('lets a signed-in admin through, not a customer, and asks only when a session cookie is present', async () => {
    const role = vi.fn(async () => 'admin');
    expect(await gateResponse(req('/'), db, role)).not.toBeNull();
    expect(role).not.toHaveBeenCalled();
    expect(await gateResponse(req('/', '__Secure-authjs.session-token=abc'), db, role)).toBeNull();
    expect(await gateResponse(req('/', 'authjs.session-token=abc'), db, async () => 'customer')).not.toBeNull();
    expect(await gateResponse(req('/', 'authjs.session-token=abc'), db, async () => { throw new Error('down'); })).not.toBeNull();
  });

  it('opens at once (no "closed" remembered, or /offline would send visitors back to a page that sends them to /offline)', async () => {
    expect(await gateResponse(req('/'), db, noSession)).not.toBeNull();
    await setShopStatus(db, { live: true });
    expect(await gateResponse(req('/'), db, noSession)).toBeNull();
  });

  it('closes within the 10 second cache, and fails open if the flag cannot be read', async () => {
    await setShopStatus(db, { live: true });
    expect(await shopIsLive(db, 0)).toBe(true);
    await setShopStatus(db, { live: false });
    expect(await shopIsLive(db, 5_000)).toBe(true); // still cached
    expect(await shopIsLive(db, 11_000)).toBe(false);
    resetGateCache();
    const broken = { prepare: () => ({ first: async () => { throw new Error('d1 down'); } }) };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await shopIsLive(broken)).toBe(true);
  });

  it('records the switch time and the offline message', async () => {
    await setShopStatus(db, { live: true, offlineMessage: 'Back January 5.' });
    const s = await getShopStatus(db);
    expect(s).toMatchObject({ live: true, offlineMessage: 'Back January 5.' });
    expect(s.liveChangedAt).toBeTruthy();
  });
});

describe('ready to go live', () => {
  const keys = (sk?: string, pk?: string, wh?: string) => {
    vi.stubEnv('STRIPE_SECRET_KEY', sk ?? '');
    vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', pk ?? '');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', wh ?? '');
  };
  it('production requires Connect through the central broker', () => {
    keys('sk_test_1', 'pk_test_1', 'whsec_1');
    expect(goLiveProblems({ SHOP_ENV: 'production' })).toHaveLength(2);
    keys('sk_live_1', 'pk_live_1', 'whsec_1');
    expect(goLiveProblems({ SHOP_ENV: 'production' })).toEqual([expect.stringMatching(/secret key/)]);
    expect(goLiveProblems({
      SHOP_ENV: 'production', SITE: '4u3d', STRIPE_CONNECT_WEBHOOK_RELAY: 'publish',
      STRIPE_CONNECT_PUBLISHABLE_KEY: 'pk_live_fixture', STRIPE_CONNECT_BROKER_KEY: 'b'.repeat(64),
    })).toEqual([]);
  });
  it('staging accepts test keys but not missing ones', () => {
    keys('sk_test_1', 'pk_test_1', 'whsec_1');
    expect(goLiveProblems({ SHOP_ENV: 'staging' })).toEqual([]);
    keys();
    expect(goLiveProblems({ SHOP_ENV: 'staging' })).toHaveLength(3);
  });
});
