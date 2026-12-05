// scripts/new-site.mjs writes into lib/sites.ts and wrangler.toml. These check what it would write
// without touching Cloudflare: the entry fits the real files, the env block can never claim a
// production domain or run a cron, and bad keys are refused before anything is created.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as ns from '../scripts/new-site.mjs';
import { siteTarget } from '../scripts/site-target';
import { TEMPLATES } from '@/components/site-sections/templates';

const opts = { key: 'bakery', name: 'Corner Bakery', email: 'hello@example.com', date: 'January 2, 2027' };

describe('new site: names and arguments', () => {
  it('accepts short DNS-safe keys and refuses the rest', () => {
    for (const k of ['bakery', 'jo-s-shop', 'a1b']) expect(ns.checkKey(k)).toBeNull();
    for (const k of ['', 'ab', 'Bakery', '1shop', 'shop-', 'a--b', 'my_shop', 'staging', 'bakery-staging', 'x'.repeat(33)]) {
      expect(ns.checkKey(k), k).not.toBeNull();
    }
  });

  it('names every resource after the key, like example-staging', () => {
    expect(ns.namesFor('example')).toEqual({
      env: 'example-staging', worker: 'example-staging', db: 'example-staging', bucket: 'example-staging-images',
      url: 'https://example-staging.your-account.workers.dev', vars: '.example-staging.vars',
    });
  });

  it('needs a name and a support email, and only acts with --apply', () => {
    expect(ns.checkArgs(ns.parseArgs(['bakery']))).toHaveLength(2);
    const o = ns.parseArgs(['bakery', '--name', 'Corner Bakery', '--email', 'hello@example.com']);
    expect(ns.checkArgs(o)).toEqual([]);
    expect(o.apply).toBe(false);
    expect(ns.parseArgs(['bakery', '--apply']).apply).toBe(true);
    expect(() => ns.parseArgs(['bakery', '--force'])).toThrow(/Unknown argument/);
  });

  it('offers exactly the templates the builder has, shop by default', () => {
    expect(ns.TEMPLATE_KEYS).toEqual(TEMPLATES.map((t) => t.key));
    expect(ns.siteEntry(opts)).toContain('homeTemplate: "shop"');
    expect(ns.siteEntry({ ...opts, template: 'soon' })).toContain('homeTemplate: "soon"');
    expect(ns.checkArgs({ ...opts, template: 'wix' })).toHaveLength(1);
  });

  it('reads bucket names from wrangler’s text listing', () => {
    const out = 'Listing buckets...\nname:           3d4u-images\ncreation_date:  2026-11-27\n\nname:           bakery-staging-images\n';
    expect(ns.bucketNames(out)).toEqual(['3d4u-images', 'bakery-staging-images']);
  });

  it('only the Left Hand Dev account', () => {
    expect(ns.ACCOUNT_ID).toBe('YOUR_CLOUDFLARE_ACCOUNT_ID');
    expect(readFileSync('scripts/new-site.mjs', 'utf8')).not.toContain('536ff023');
  });
});

describe('new site: what it writes', () => {
  const sites = readFileSync('lib/sites.ts', 'utf8');
  const toml = readFileSync('wrangler.toml', 'utf8');

  it('slots the entry into the real SITES list once, with no logo and no contact form', () => {
    expect(ns.hasSite(sites, '3d4u')).toBe(true);
    expect(ns.hasSite(sites, 'example')).toBe(true);
    expect(ns.hasSite(sites, 'bakery')).toBe(false);
    const entry = ns.siteEntry(opts);
    const out = ns.insertSiteEntry(sites, entry);
    expect(ns.hasSite(out, 'bakery')).toBe(true);
    expect(out.indexOf(entry)).toBeLessThan(out.indexOf(ns.SITES_ANCHOR));
    expect(entry).toContain('logo: null');
    expect(entry).toContain('contactForm: null');
    expect(entry).toContain('siteUrl: "https://bakery-staging.your-account.workers.dev"');
    expect(() => ns.insertSiteEntry(out + ns.SITES_ANCHOR, entry)).toThrow(/exactly once/);
  });

  it('quotes whatever the name holds, so it cannot break the file', () => {
    const entry = ns.siteEntry({ ...opts, name: 'Jo\'s "Best" \\ Shop' });
    expect(entry).toContain('name: "Jo\'s \\"Best\\" \\\\ Shop"');
  });

  it('the env block is workers.dev only: no routes, no cron, its own database and bucket', () => {
    const block = ns.envBlock({ ...opts, dbId: '00000000-0000-0000-0000-000000000000' });
    expect(ns.hasEnv(toml, 'example-staging')).toBe(true);
    expect(ns.hasEnv(toml, 'bakery-staging')).toBe(false);
    expect(ns.hasEnv(toml + block, 'bakery-staging')).toBe(true);
    expect(block).toContain('workers_dev = true');
    expect(block).toContain('routes = []');
    expect(block).toContain('crons = []');
    expect(block).toContain('SITE = "bakery"');
    expect(block).toContain('SHOP_ENV = "staging"');
    expect(block).toContain('database_name = "bakery-staging"');
    expect(block).toContain('bucket_name = "bakery-staging-images"');
    expect(block).not.toMatch(/custom_domain|lefthanddev\.com|example\.shop/);
  });
});

describe('admin scripts: --site', () => {
  it('points at that site’s staging database', () => {
    expect(siteTarget(['x'])).toBeNull();
    expect(siteTarget(['--site', 'example'])).toEqual(['example-staging', '--remote', '--env', 'example-staging']);
    expect(siteTarget(['--site', '3d4u'])).toEqual(['3d4u-staging', '--remote', '--env', 'staging']);
    expect(() => siteTarget(['--site'])).toThrow();
    expect(() => siteTarget(['--site', 'Bad Key'])).toThrow();
  });
});
