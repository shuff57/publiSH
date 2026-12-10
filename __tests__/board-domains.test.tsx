// The Own domain fold on publiSH's owner board (components/owner/OwnerAdmin.tsx DomainPanel): the field to add one, the
// records to copy, Pending / Verified / In use, Check now and Remove, and a refused add said on that card. The site and
// domain are made up (a provisioned site, so its stage is the board's).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));

const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');

const KEY = 'tryout-b1';
const SESSION = 's'.repeat(48);
const render = async (q: Record<string, string> = {}) => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve(q) })) as ReactElement);
const cardOf = (html: string) => {
  const from = html.indexOf(`id="site-${KEY}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};
const records = JSON.stringify([
  { type: 'CNAME', name: 'www.example.com', value: 'sites.lefthanddev.com' },
  { type: 'TXT', name: '_cf-custom-hostname.www.example.com', value: 'owner-proof-123' },
]);
const setDomain = (o: { status?: string; verified?: boolean; inUse?: boolean; problem?: string } = {}) =>
  sqlite
    .prepare('INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(KEY, 'www.example.com', 'cf-1', o.status ?? 'pending', records, o.problem ?? '', o.verified ? '2026-12-10T10:00:00Z' : null, o.inUse ? '2026-12-11T10:00:00Z' : null, new Date().toISOString());

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', 'preview')").run(KEY);
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', '');
  vi.stubEnv('CF_ZONE_ID', 'a'.repeat(32));
  vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'test-token');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey('3d4u');
});

describe('the Own domain fold', () => {
  it('no domain yet: the field and Add, posting to the owner route', async () => {
    const card = cardOf(await render());
    expect(card).toContain('Own domain');
    expect(card).toContain('action="/api/publish/owner/domain"');
    expect(card).toMatch(/<input[^>]*name="hostname"[^>]*>/);
    expect(card).toContain('placeholder="www.example.com"');
    expect(card).toContain('value="add"');
    expect(card).toContain('Add the domain');
    expect(card).toContain('CNAME flattening');
    // Nothing filled: the board never sends without the owner pressing.
    expect(card).not.toContain('value="check"');
  });

  it('without the token the field and button are off, and it says why', async () => {
    vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', '');
    const card = cardOf(await render());
    expect(card).toMatch(/<button[^>]*disabled=""[^>]*>Add the domain/);
    expect(card).toContain('Cloudflare token and zone aren’t set');
  });

  it('pending: the records to copy (only the stored ones), Check now and Remove', async () => {
    setDomain({ problem: 'custom hostname does not CNAME to this zone.' });
    const card = cardOf(await render());
    expect(card).toContain('>Pending<');
    expect(card).toContain('www.example.com');
    expect(card).toContain('sites.lefthanddev.com');
    expect(card).toContain('_cf-custom-hostname.www.example.com');
    expect(card).toContain('owner-proof-123');
    expect((card.match(/>CNAME</g) ?? []).length).toBe(1);
    expect((card.match(/>TXT</g) ?? []).length).toBe(1);
    expect(card).toContain('Cloudflare says: “custom hostname does not CNAME to this zone.”');
    expect(card).toContain('value="check"');
    expect(card).toContain('value="remove"');
    expect(card).toContain('DNS only');
  });

  it('verified, then in use', async () => {
    setDomain({ status: 'verified', verified: true });
    let card = cardOf(await render());
    expect(card).toContain('>Verified<');
    expect(card).toContain('the first time the site is live');
    sqlite.exec(`UPDATE site_domains SET in_use_at = '2026-12-11T10:00:00Z'`);
    card = cardOf(await render());
    expect(card).toContain('>In use<');
    expect(card).toContain('https://www.example.com');
    expect(card).toContain('Signing in stays on');
  });

  it('in use but no longer verified: Pending, and says the site is back at its lefthanddev address', async () => {
    setDomain({ status: 'pending', verified: true, inUse: true, problem: 'custom hostname does not CNAME to this zone.' });
    const card = cardOf(await render());
    expect(card).toContain('>Pending<');
    expect(card).not.toContain('>In use<');
    expect(card).toContain('Not working: in use since');
    expect(card).toContain('data-state="pending">Pending<');
    expect(card).toContain('so the site is back at');
  });

  it('a refused add says why on that card, with the fold open', async () => {
    const card = cardOf(await render({ error: 'domain_own', site: KEY, did: 'domain_add' }));
    expect(card).toMatch(/<details[^>]*open=""[^>]*><summary>Own domain/);
    expect(card).toContain('one of our own addresses');
    // The generic "couldn't be saved" stage error is not shown for it.
    expect(card).not.toContain('didn’t go through for');
  });

  it('an added domain says so at the card’s top', async () => {
    setDomain();
    const card = cardOf(await render({ saved: KEY, site: KEY, did: 'domain_add' }));
    expect(card).toContain('www.example.com added. Next: send the client the records under Own domain.');
  });

  it('4U3D has no Own domain fold (its stage is not the board’s)', async () => {
    const html = await render();
    const from = html.indexOf('id="site-3d4u"');
    const card = html.slice(from, html.indexOf('</li>', from));
    expect(from).toBeGreaterThan(-1);
    expect(card).not.toContain('Own domain');
  });
});
