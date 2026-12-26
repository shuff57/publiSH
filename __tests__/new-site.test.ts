// scripts/new-site.mjs writes into lib/sites.ts and wrangler.toml. These check what it would write
// without touching Cloudflare: the entry fits the real files, the env block can never claim a
// production domain or run a cron, and bad keys are refused before anything is created.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as ns from '../scripts/new-site.mjs';
import { siteTarget } from '../scripts/site-target';
import { TEMPLATES, templateDoc } from '@/components/site-sections/templates';

const opts = { key: 'bakery', name: 'Corner Bakery', email: 'hello@example.com', date: 'January 2, 2027' };

describe('new site: names and arguments', () => {
  it('accepts short DNS-safe keys and refuses the rest', () => {
    for (const k of ['bakery', 'jo-s-shop', 'a1b']) expect(ns.checkKey(k)).toBeNull();
    for (const k of ['', 'ab', 'Bakery', '1shop', 'shop-', 'a--b', 'my_shop', 'staging', 'bakery-staging', 'x'.repeat(33)]) {
      expect(ns.checkKey(k), k).not.toBeNull();
    }
  });

  it('refuses the names that would land on publiSH’s own Worker or a Left Hand Dev address, and keeps its list equal to the provisioning check', async () => {
    // "publish" would become the Worker and database publish-staging.
    for (const k of ['publish', 'showcase', 'lefthanddev', 'login', 'mail', 'www', 'admin']) expect(ns.checkKey(k), k).toMatch(/reserved|staging/);
    expect(ns.checkKey('publish-2')).toBeNull();
    const { RESERVED_SITE_KEYS } = await import('@/lib/site-config');
    expect([...ns.RESERVED_SITE_KEYS].sort()).toEqual([...RESERVED_SITE_KEYS].sort());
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

  it('can start the client’s Get started answers from a JSON file', () => {
    const sql = ns.profileSql(JSON.stringify({ name: "Jo's Bakery", phone: '555' }));
    expect(sql).toContain(`'{"name":"Jo''s Bakery","phone":"555"}'`);
    expect(sql).toMatch(/^INSERT INTO site_profile/);
    expect(() => ns.profileSql('[1]')).toThrow(/one JSON object/);
    expect(ns.checkArgs({ ...ns.parseArgs(['bakery', '--name', 'B', '--email', 'b@example.com', '--profile', '/no/such/file.json']) })).toEqual([expect.stringMatching(/^--profile:/)]);
  });

  it('offers exactly the templates the builder has, shop by default', () => {
    expect(ns.TEMPLATE_KEYS).toEqual(TEMPLATES.map((t) => t.key));
    expect(ns.siteEntry(opts)).toContain('homeTemplate: "shop"');
    expect(ns.siteEntry({ ...opts, template: 'soon' })).toContain('homeTemplate: "soon"');
    expect(ns.checkArgs({ ...opts, template: 'wix' })).toHaveLength(1);
  });

  it('starts a site with the privacy kind of its Home template', () => {
    for (const t of TEMPLATES) {
      const doc = templateDoc(t.key, 'X');
      expect(ns.kindOf(t.key), t.key).toBe(doc.policy ?? 'shops');
    }
    expect(ns.siteEntry({ ...opts, template: 'bakery' })).toContain('businessKind: "food"');
    expect(ns.siteEntry({ ...opts, template: 'candles' })).toContain('businessKind: "shops"');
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
    expect(ns.hasSite(sites, '4u3d')).toBe(true);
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

  it('the env block is workers.dev only: with the Connect cron, its own database and bucket', () => {
    const block = ns.envBlock({ ...opts, dbId: '00000000-0000-0000-0000-000000000000' });
    expect(ns.hasEnv(toml, 'example-staging')).toBe(true);
    expect(ns.hasEnv(toml, 'bakery-staging')).toBe(false);
    expect(ns.hasEnv(toml + block, 'bakery-staging')).toBe(true);
    expect(block).toContain('workers_dev = true');
    expect(block).toContain('preview_urls = false');
    expect(block).toContain('routes = []');
    expect(block).toContain('crons = ["*/10 * * * *"]');
    expect(block).toContain('STRIPE_CONNECT_WEBHOOK_RELAY = "publish"');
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
    expect(siteTarget(['--site', '4u3d'])).toEqual(['3d4u-staging', '--remote', '--env', 'staging']);
    expect(() => siteTarget(['--site'])).toThrow();
    expect(() => siteTarget(['--site', 'Bad Key'])).toThrow();
  });
});

describe('open previews', () => {
  it('a new site starts as an open preview; 4U3D and publiSH never are', () => {
    expect(ns.envBlock({ key: 'bakery', name: 'Corner Bakery', dbId: 'x' })).toMatch(/^PREVIEW = "open"$/m);
    // Its favicon is publiSH's while it is a preview: the Worker must see /favicon.ico before the asset does.
    expect(ns.envBlock({ key: 'bakery', name: 'Corner Bakery', dbId: 'x' })).toMatch(/^run_worker_first = \[.*"\/favicon\.ico".*\]$/m);
    const toml = readFileSync('wrangler.toml', 'utf8');
    const head = toml.slice(0, toml.indexOf('[env.'));
    expect(head).not.toMatch(/^PREVIEW\s*=/m);
    const block = (env: string) => {
      const start = toml.indexOf(`[env.${env}]`);
      const next = toml.slice(start + 1).search(/^\[env\.(?!.*\.)/m);
      return toml.slice(start, next < 0 ? undefined : start + 1 + next);
    };
    for (const env of ['staging', 'showcase']) expect(block(env), env).not.toMatch(/^PREVIEW\s*=/m);
  });

  it('holds back accounts and email sign-up always, the form without one, and the cart only without checkout or orders by message', async () => {
    const { previewOff, offFor } = await import('@/lib/preview');
    expect(previewOff({ contactForm: 'x', orderBy: undefined }, {})).toBeNull();
    const off = previewOff({ contactForm: null, orderBy: { label: 'm', href: 'https://ig.me/m/x', note: '' } }, { PREVIEW: 'open' })!;
    expect(off.map((o) => o.title)).toEqual(['Customer accounts', 'Policies', 'Email sign-up', 'The contact form']);
    expect(offFor(off, '/terms')?.title).toBe('Policies');
    expect(offFor(off, '/account/orders')?.title).toBe('Customer accounts');
    expect(offFor(off, '/custom')?.title).toBe('The contact form');
    expect(offFor(off, '/customs')).toBeNull();
    expect(previewOff({ contactForm: 'x', orderBy: undefined }, { PREVIEW: 'open' })!.map((o) => o.title)).toContain('Cart and checkout');
  });
});

describe('preview editor login', () => {
  it('makes readable temporary passwords and replaces an old one on a re-run', async () => {
    const po = await import('../scripts/preview-owner');
    const a = po.tempPassword();
    expect(a).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$/);
    expect(po.tempPassword()).not.toBe(a);
    expect(po.previewEmail('bakery')).toBe('bakery@preview.lefthanddev.com');
    const sql = po.upsertOwnerSql(" Jo'S@Example.com ", { hash: 'ab', salt: 'cd' });
    expect(sql).toContain("'jo''s@example.com'");
    expect(sql).toMatch(/ON CONFLICT\(email\) DO UPDATE SET password_hash = excluded\.password_hash, salt = excluded\.salt;$/);
  });
});
