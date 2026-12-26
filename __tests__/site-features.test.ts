// The owner's switch for classes (lib/site-features.ts): what site() then says, when switching off is refused, and
// that a site nobody touched behaves as its config says. Made-up classes and people only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let admin = true;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: admin ? 'admin' : 'customer' } }) }));

const cl = await import('@/lib/classes');
const features = await import('@/lib/site-features');
const { clearFeatures, FEATURES_TTL_MS } = await import('@/lib/site-features-store');
const { site, setSiteKey, publicSite, configuredSite } = await import('@/lib/site');
const { hasCustomers } = await import('@/lib/sign-in-status');
const { SITES } = await import('@/lib/sites');
// Made-up client sites: the public copy of this code has no real ones.
await import('./helpers/test-sites');
const { siteLinks } = await import('@/components/site-sections/links');
const { builtInMenus } = await import('@/lib/site-menus');
const route = await import('@/app/api/admin/features/route');
const lostRoute = await import('@/app/api/class-passes/lost/route');

const db = () => d1(sqlite);
const TZ = 'America/Los_Angeles';
const NOW = new Date('2027-01-05T18:00:00Z');
const LATER = new Date('2027-02-05T18:00:00Z');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  admin = true;
  clearFeatures();
  setSiteKey('4u3d');
});
afterEach(() => {
  clearFeatures();
  setSiteKey(undefined);
});

const linked = () => siteLinks(site()).some((l) => l.href === '/classes');

async function booked() {
  const c = await cl.saveClass(db(), { name: 'Wheel class', price: '0', seats: 4, pay: 'there' }, { isImage: () => true, canPayOnline: false });
  if (!c.ok) throw new Error(c.error);
  const d = await cl.addDate(db(), c.id, { start: '2027-01-09T10:00', end: '2027-01-09T12:00' }, TZ, NOW);
  if (!d.ok) throw new Error(d.error);
  const b = await cl.book(db(), { classId: c.id, dateId: d.id, seats: 1, name: 'Person 1', email: 'p1@example.com' }, { now: NOW });
  if (!b.ok) throw new Error(b.error);
  return b.id;
}

/** A pass as bought, with what is left on it. */
function pass(kind: 'pack' | 'term', left: number, ends: string | null = null) {
  const [{ id }] = sqlite.prepare(`INSERT INTO class_passes (name, kind, credits, scope, price_cents, holder_name, holder_email, status, ends_at)
    VALUES ('Test pass', '${kind}', ${kind === 'pack' ? 5 : 'NULL'}, 'all', 5000, 'Person 2', 'p2@example.com', 'active', ${ends ? `'${ends}'` : 'NULL'}) RETURNING id`).all() as { id: number }[];
  if (kind === 'pack') sqlite.exec(`INSERT INTO class_pass_moves (pass_id, kind, credits, created_at) VALUES (${id}, 'issue', ${left}, '2027-01-01 00:00:00')`);
  return id;
}

describe('a site nobody has switched', () => {
  it('is as its config says, on every built-in site', async () => {
    for (const key of Object.keys(SITES)) {
      setSiteKey(key);
      await features.loadSiteFeatures(db(), true);
      expect(site(), key).toBe(SITES[key as keyof typeof SITES]);
    }
  });

  it('stays that way before the database has the table', async () => {
    sqlite.exec('DROP TABLE site_features');
    await expect(features.loadSiteFeatures(db(), true)).resolves.toBeUndefined();
    expect(site().classes).toBeFalsy();
    expect(await features.setClasses(db(), true)).toMatchObject({ ok: false });
    expect(site().classes).toBeFalsy();
  });
});

describe('switching classes on', () => {
  it('turns on what a classes site has, at once, and off again', async () => {
    expect(linked()).toBe(false);
    expect(await features.setClasses(db(), true)).toEqual({ ok: true, classes: true });
    expect(site().classes).toBe(true);
    expect(publicSite().classes).toBe(true);
    expect(linked()).toBe(true);
    expect(await features.setClasses(db(), false)).toEqual({ ok: true, classes: false });
    expect(site().classes).toBeFalsy();
    expect(linked()).toBe(false);
  });

  it('puts Classes in the built-in menus of every kind of site, including a menu-style one', async () => {
    for (const key of ['4u3d', 'testcandles', 'testdiner', 'testclub']) {
      setSiteKey(key);
      await features.setClasses(db(), true);
      expect(builtInMenus(site()).header.some((l) => l.href === '/classes'), key).toBe(true);
      expect(linked(), key).toBe(true);
      await features.setClasses(db(), false);
      expect(builtInMenus(site()).header.some((l) => l.href === '/classes'), key).toBe(false);
      expect(linked(), key).toBe(false);
    }
  });

  it('can switch off a site whose config has classes on', async () => {
    setSiteKey('testcandles');
    expect(site().classes).toBe(true);
    await features.setClasses(db(), false);
    expect(site().classes).toBe(false);
    expect((SITES as Record<string, { classes?: boolean }>).testcandles.classes).toBe(true);
  });

  it('is read from the database by another isolate, at most once a minute unless asked again', async () => {
    const at = Date.now();
    await features.loadSiteFeatures(db(), false, at);
    sqlite.exec(`INSERT INTO site_features (name, enabled, updated_at) VALUES ('classes', 1, 'x')`);
    await features.loadSiteFeatures(db(), false, at + 1000);
    expect(site().classes).toBeFalsy();
    await features.loadSiteFeatures(db(), false, at + FEATURES_TTL_MS);
    expect(site().classes).toBe(true);
    sqlite.exec(`UPDATE site_features SET enabled = 0`);
    await features.loadSiteFeatures(db(), true, at + FEATURES_TTL_MS + 1);
    expect(site().classes).toBeFalsy();
  });

  it('never carries over to another site, or to publiSH’s own', async () => {
    await features.setClasses(db(), true);
    setSiteKey('testdiner');
    expect(site().classes).toBeFalsy();
    setSiteKey('showcase');
    expect(await features.setClasses(db(), true)).toMatchObject({ ok: false });
  });
});

describe('switching classes off', () => {
  beforeEach(async () => {
    await features.setClasses(db(), true);
  });

  it('is refused while someone has a seat still to come, and allowed once it is over or cancelled', async () => {
    const id = await booked();
    expect(await features.setClasses(db(), false, NOW)).toEqual({ ok: false, error: expect.stringContaining('1 booking is still to come') });
    expect(site().classes).toBe(true);
    expect(await features.classesStillInUse(db(), LATER)).toBeNull();
    await cl.cancelBooking(db(), id, { now: NOW, byOwner: true });
    expect(await features.setClasses(db(), false, NOW)).toEqual({ ok: true, classes: false });
  });

  it('is refused while a pass has classes or time left, not for a used-up or ended one', async () => {
    pass('pack', 0);
    pass('term', 0, '2027-01-01 00:00:00');
    expect(await features.classesStillInUse(db(), NOW)).toBeNull();
    pass('pack', 2);
    pass('term', 0, '2027-03-01 00:00:00');
    expect(await features.classesStillInUse(db(), NOW)).toContain('2 class passes are still in use');
  });
});

describe('money and holders after the switch', () => {
  beforeEach(async () => {
    await features.setClasses(db(), true);
  });

  it('is refused while a refund is still to be made, or a pass is still being paid for', async () => {
    const id = await booked();
    await cl.cancelBooking(db(), id, { now: NOW, byOwner: true });
    sqlite.exec(`UPDATE bookings SET refund_failed = 1 WHERE id = ${id}`);
    const refunded = pass('pack', 0);
    sqlite.exec(`UPDATE class_passes SET status = 'refunded', refund_failed = 1 WHERE id = ${refunded}`);
    const late = pass('pack', 0);
    sqlite.exec(`UPDATE class_passes SET status = 'cancelled', paid_late_at = '2027-01-02 00:00:00' WHERE id = ${late}`);
    expect(await features.classesStillInUse(db(), LATER)).toContain('3 refunds are still to be made');
    sqlite.exec(`UPDATE bookings SET refund_failed = 0; UPDATE class_passes SET refund_failed = 0, refunded_cents = price_cents + tax_cents`);
    expect(await features.classesStillInUse(db(), LATER)).toBeNull();
    const paying = pass('pack', 0);
    sqlite.exec(`UPDATE class_passes SET status = 'pending_payment', created_at = datetime('now', '-3 hours') WHERE id = ${paying}`);
    expect(await features.classesStillInUse(db(), LATER)).toContain('1 class pass is still in use');
  });

  it('keeps “I lost my pass code” working for a holder when classes are off', async () => {
    await features.setClasses(db(), false);
    const lost = () => lostRoute.POST(new Request('http://localhost/api/class-passes/lost', { method: 'POST', headers: { origin: 'http://localhost' }, body: 'email=nobody%40example.com' }));
    expect((await lost()).status).toBe(404);
    pass('pack', 2);
    expect((await lost()).status).toBe(303);
  });

  it('never asks the switch before showing a holder their pass, or before the daily pass job', () => {
    for (const f of ['app/pass/[token]/page.tsx', 'app/classes/passes/thanks/[token]/page.tsx', 'app/api/class-passes/[token]/cancel/route.ts', 'app/api/class-passes/[token]/resend/route.ts']) {
      expect(readFileSync(path.join(process.cwd(), f), 'utf8'), f).not.toMatch(/\.classes\b/);
    }
    expect(readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8')).not.toContain('paymentsKnown && site().classes');
  });

  it('never takes a way of signing in from a site with nothing for sale', async () => {
    setSiteKey('testclub');
    await features.setClasses(db(), true);
    expect(site().classes).toBe(true);
    expect(hasCustomers(configuredSite())).toBe(false);
    expect(readFileSync(path.join(process.cwd(), 'app/login/page.tsx'), 'utf8')).toContain('hasCustomers(configuredSite())');
  });

  it('does not remember a read that failed', async () => {
    clearFeatures();
    const broken = { prepare: () => { throw new Error('down'); } } as unknown as D1Database;
    await features.loadSiteFeatures(broken);
    await features.loadSiteFeatures(db());
    expect(site().classes).toBe(true);
  });
});

describe('PUT /api/admin/features', () => {
  const put = (body: unknown) => route.PUT(new Request('http://localhost/api/admin/features', { method: 'PUT', headers: { origin: 'http://localhost' }, body: JSON.stringify(body) }));

  it('switches for an admin, and says why when it can’t', async () => {
    expect((await put({ classes: true })).status).toBe(200);
    expect(site().classes).toBe(true);
    await booked();
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const res = await put({ classes: false });
    vi.useRealTimers();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining('booking') });
  });

  it('refuses anyone else, and anything but on or off', async () => {
    expect((await put({ classes: 'yes' })).status).toBe(400);
    admin = false;
    expect((await put({ classes: true })).status).toBe(401);
    expect(site().classes).toBeFalsy();
  });
});
