// Step 2 of the Wix review (2026-12-08): the editor's Checks, and robots.txt / sitemap.xml for every
// hosted site, closed until the site is live in production.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { newSection } from '@/lib/builder/ops';
import type { PageDoc, Section } from '@/lib/builder/types';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { pageChecks } from '@/components/site-sections/checks';
import { openToSearch, robotsTxt, sitemapPaths, sitemapXml } from '@/lib/sitemap';
import { AI_CRAWLERS } from '@/lib/ai-crawlers';
import { showcaseRobots } from '@/lib/showcase';

const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const ids = (doc: PageDoc, meta?: Parameters<typeof pageChecks>[1]) => pageChecks(doc, meta).map((c) => `${c.level}:${c.id.replace(/^[^:]+:/, '')}`);

describe('page checks', () => {
  it('flags photos without a description, buttons that go nowhere, and unnamed logos', () => {
    const photo = newSection(SECTION_DEFS.photo);
    photo.content.image = '/templates/photos/bagels.webp';
    const hero = newSection(SECTION_DEFS.hero);
    hero.content.image = '/templates/photos/bagels.webp';
    hero.content.primary = { label: 'Order now', href: '' };
    const gallery = newSection(SECTION_DEFS.gallery);
    gallery.content.photos = [
      { image: '/templates/a.webp', alt: '', caption: '' },
      { image: '/templates/b.webp', alt: 'Bread', caption: '' },
      { image: '/templates/c.webp', alt: '', caption: '' },
    ];
    const logos = newSection(SECTION_DEFS.features, 'logos');
    logos.content.items = [{ title: '', text: '', image: '/templates/arch.svg', link: { label: '', href: '' } }];
    const got = pageChecks(page(hero, photo, gallery, logos));
    expect(got.map((c) => c.level + ':' + c.id.split(':')[1])).toEqual(['tip:imageAlt', 'fix:link0', 'fix:imageAlt', 'fix:photos', 'fix:logos']);
    expect(got.find((c) => c.id.endsWith('photos'))?.text).toMatch(/^2 photos in/);
    // Each one opens its section.
    expect(got.every((c) => c.section)).toBe(true);
  });

  it('ignores hidden sections, and a page with words and descriptions is clean', () => {
    const photo = newSection(SECTION_DEFS.photo);
    photo.content.image = '/templates/photos/bagels.webp';
    expect(pageChecks(page({ ...photo, hidden: true }, newSection(SECTION_DEFS.text)))).toEqual([]);
    photo.content.imageAlt = 'Bagels on a tray';
    expect(pageChecks(page(photo, newSection(SECTION_DEFS.text)))).toEqual([]);
  });

  it('suggests a heading, a search description and a share picture where the page has settings', () => {
    const p = newSection(SECTION_DEFS.photo);
    let opened = 0;
    const meta = { description: '', shareImage: '', openSettings: () => opened++ };
    expect(ids(page(p), meta)).toEqual(['tip:heading', 'tip:description', 'tip:share']);
    const desc = pageChecks(page(newSection(SECTION_DEFS.text)), { ...meta, description: 'x'.repeat(170) }).find((c) => c.id === 'description');
    expect(desc?.text).toMatch(/170 characters/);
    desc?.fix?.run();
    expect(opened).toBe(1);
    // A photo on the page stands in for the share picture.
    const withPhoto = newSection(SECTION_DEFS.photo);
    withPhoto.content.image = '/templates/photos/bagels.webp';
    withPhoto.content.imageAlt = 'Bagels';
    expect(ids(page(newSection(SECTION_DEFS.text), withPhoto), { ...meta, description: 'Fresh bagels daily.' })).toEqual([]);
  });
});

let sqlite: DatabaseSync;
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

describe('robots.txt and sitemap.xml', () => {
  it('stays closed off production, on a preview, and while the shop is offline', async () => {
    const db = d1(sqlite);
    sqlite.exec('UPDATE shop_settings SET live = 1');
    expect(await openToSearch(db, { SHOP_ENV: 'staging' })).toBe(false);
    expect(await openToSearch(db, { SHOP_ENV: 'production', PREVIEW: 'open' })).toBe(false);
    expect(await openToSearch(db, { SHOP_ENV: 'production' })).toBe(true);
    sqlite.exec('UPDATE shop_settings SET live = 0');
    expect(await openToSearch(db, { SHOP_ENV: 'production' })).toBe(false);
    expect(robotsTxt(false, 'https://x.example')).toBe('User-agent: *\nDisallow: /\n');
    const open = robotsTxt(true, 'https://x.example');
    expect(open).toContain('Disallow: /admin');
    expect(open).toContain('Sitemap: https://x.example/sitemap.xml');
  });

  // The AI promise (lib/ai-crawlers.ts): known AI crawlers are asked to stay away, search engines are not.
  it('asks known AI training crawlers to stay away from an open site, and keeps search engines and AI search welcome', () => {
    for (const ua of ['GPTBot', 'ClaudeBot', 'anthropic-ai', 'Google-Extended', 'CCBot', 'Applebot-Extended', 'Bytespider', 'meta-externalagent', 'Amazonbot', 'cohere-ai', 'cohere-training-data-crawler', 'AI2Bot', 'PanguBot', 'Diffbot', 'omgili', 'Timpibot']) {
      expect(AI_CRAWLERS, ua).toContain(ua);
    }
    // Training only (owner, 2026-12-11): AI search and answer bots may still find and link to a shop.
    for (const ua of ['PerplexityBot', 'OAI-SearchBot', 'Claude-SearchBot', 'Googlebot', 'Bingbot']) {
      expect(AI_CRAWLERS as readonly string[], ua).not.toContain(ua);
      expect(showcaseRobots(), ua).not.toContain(`User-agent: ${ua}\n`);
    }
    // A hosted site closes the whole site to them (by default: lib/ai-crawler-setting.ts); publiSH only its makers pages.
    for (const [name, txt, closed] of [['site', robotsTxt(true, 'https://testcandles.example'), 'Disallow: /'], ['publiSH', showcaseRobots(), 'Disallow: /makers\nDisallow: /api/makers']] as const) {
      const groups = txt.trim().split(/\n\s*\n/);
      // Search engines: everything but the private pages (on a site), and the sitemap still last.
      expect(groups[0], name).toMatch(/^User-agent: \*\nAllow: \/(\n|$)/);
      expect(groups.at(-1), name).toMatch(/^Sitemap: https:\/\/\S+\/sitemap\.xml$/);
      // One group per AI crawler.
      for (const ua of AI_CRAWLERS) expect(groups, `${name} ${ua}`).toContain(`User-agent: ${ua}\n${closed}`);
      expect(groups, name).toHaveLength(AI_CRAWLERS.length + 2);
      // Search crawlers are never named, so they follow the * group.
      expect(txt, name).not.toMatch(/User-agent: (Googlebot|Bingbot|Applebot)\n/);
    }
    expect(robotsTxt(true, 'https://testcandles.example')).toContain('Disallow: /admin');
    // A closed site stays closed to every bot, AI crawlers included.
    expect(robotsTxt(false, 'https://testcandles.example')).toBe('User-agent: *\nDisallow: /\n');
  });

  it('lists the fixed pages and published pages of the owner’s own, never drafts', async () => {
    const db = d1(sqlite);
    sqlite.exec(`INSERT INTO site_pages (key, slug, title, published, published_at) VALUES ('c1', 'gift-guide', 'Gift guide', '{"version":1,"sections":[]}', CURRENT_TIMESTAMP)`);
    sqlite.exec(`INSERT INTO site_pages (key, slug, title, draft) VALUES ('c2', 'secret', 'Secret', '{"version":1,"sections":[]}')`);
    const paths = await sitemapPaths(db);
    expect(paths.slice(0, 2)).toEqual(['/', '/maker']);
    expect(paths).toContain('/gift-guide');
    expect(paths).not.toContain('/secret');
    expect(sitemapXml('https://x.example', ['/', '/a&b'])).toContain('<loc>https://x.example/a&amp;b</loc>');
  });
});
