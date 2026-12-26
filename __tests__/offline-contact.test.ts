// The Go Live gate (lib/shop-gate.ts) and the old /contact and /about addresses, through the real Worker entry
// (custom-worker.js): while a site is offline both go to /offline before the pages' own "go to /custom" and
// "go to /maker" run (owner, 2026-12-12: "back to the offline notice"); a site whose contact page lives at /contact
// keeps it open, like /custom. Made-up sites only; the app behind the Worker is a stand-in that answers "app".
import { beforeEach, describe, expect, it, vi } from 'vitest';
import stub from './helpers/open-next-worker-stub.js';
import { SITES, type SiteConfig } from '@/lib/sites';
import { resetGateCache } from '@/lib/shop-gate';
import './helpers/test-sites';

const app = vi.spyOn(stub, 'fetch');
// A made-up site that keeps its contact page at /contact (lib/contact-path.ts).
(SITES as Record<string, SiteConfig>).teststudio = { ...(SITES as Record<string, SiteConfig>).testclub, key: 'teststudio', name: 'Test Studio', contactPath: '/contact' };

let live = 0;
const db = { prepare: () => ({ bind() { return this; }, first: async () => ({ live }), all: async () => ({ results: [] }), run: async () => ({}) }) };
const fetchAs = async (site: string, path: string) => {
  const { default: worker } = await import('../custom-worker.js');
  return worker.fetch(new Request(`https://${site}.lefthanddev.com${path}`), { SITE: site, DB: db, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
};

beforeEach(() => {
  resetGateCache();
  app.mockClear();
});

describe('while the site is offline', () => {
  beforeEach(() => {
    live = 0;
  });

  it('/contact and /about go to the offline notice (307), before the app, on a site without its own /contact', async () => {
    for (const path of ['/contact?x=1', '/contact', '/about?x=1', '/about']) {
      const res = await fetchAs('testclub', path);
      expect(res.status, path).toBe(307);
      expect(res.headers.get('location'), path).toBe('https://testclub.lefthanddev.com/offline');
    }
    expect(app).not.toHaveBeenCalled();
  });

  it('the request form stays open: /custom everywhere, and /contact where the contact page lives', async () => {
    expect((await fetchAs('testclub', '/custom?x=1')).status).toBe(200);
    expect((await fetchAs('teststudio', '/contact?x=1')).status).toBe(200);
    expect((await fetchAs('teststudio', '/custom')).status).toBe(200);
    expect(app).toHaveBeenCalledTimes(3);
    // ...and that site's /about still waits for the shop to open.
    expect((await fetchAs('teststudio', '/about')).headers.get('location')).toBe('https://teststudio.lefthanddev.com/offline');
  });
});

describe('while the site is live', () => {
  it('the gate lets /contact and /about through to the pages (they send visitors on, or show the page)', async () => {
    live = 1;
    for (const [site, path] of [['testclub', '/contact?x=1'], ['testclub', '/about?x=1'], ['teststudio', '/contact']]) {
      const res = await fetchAs(site, path);
      expect(res.status, `${site} ${path}`).toBe(200);
    }
    expect(app).toHaveBeenCalledTimes(3);
  });
});
