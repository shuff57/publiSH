// Getting a launched site found (2026-12-08): the Google Search Console launch script's pieces, and
// IndexNow pings to Bing on Publish (only for a live production site).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import * as gs from '../scripts/google-search';
import { indexNowBody, indexNowKey, pingIndexNow } from '@/lib/indexnow';

describe('the Search Console script', () => {
  it('takes a domain (cleaned up), an optional client owner, and acts only with --apply', () => {
    expect(gs.parseArgs(['https://www.Example.com/shop'])).toEqual({ domain: 'example.com', owner: null, apply: false });
    expect(gs.parseArgs(['example.com', '--owner', 'Client@Gmail.com', '--apply'])).toEqual({ domain: 'example.com', owner: 'client@gmail.com', apply: true });
    expect(() => gs.parseArgs(['not a domain'])).toThrow(/domain/);
    expect(() => gs.parseArgs(['example.com', '--owner', 'nope'])).toThrow(/email/);
    expect(() => gs.parseArgs(['example.com', '--force'])).toThrow(/Unknown argument/);
  });

  it('names the property, sitemap, zone and TXT record the way Google and Cloudflare expect', () => {
    expect(gs.scSite('example.com')).toBe('sc-domain:example.com');
    expect(gs.sitemapUrl('example.com')).toBe('https://example.com/sitemap.xml');
    expect(gs.zoneOf('shop.example.com')).toBe('example.com');
    expect(gs.txtRecord('example.com', 'google-site-verification=abc')).toMatchObject({ type: 'TXT', name: 'example.com', content: '"google-site-verification=abc"' });
    expect(gs.SCOPES).toEqual(['https://www.googleapis.com/auth/siteverification', 'https://www.googleapis.com/auth/webmasters']);
  });

  it('signs in with PKCE (S256)', () => {
    const { verifier, challenge } = gs.pkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });
});

let sqlite: DatabaseSync;
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

describe('IndexNow', () => {
  it('has a fixed key per site and sends full page addresses', () => {
    expect(indexNowKey('3d4u')).toMatch(/^[0-9a-f]{32}$/);
    expect(indexNowKey('3d4u')).toBe(indexNowKey('3d4u'));
    expect(indexNowKey('3d4u')).not.toBe(indexNowKey('showcase'));
    expect(indexNowBody('https://example.com', 'k', ['/', '/maker', '/'])).toEqual({ host: 'example.com', key: 'k', keyLocation: 'https://example.com/indexnow.txt', urlList: ['https://example.com/', 'https://example.com/maker'] });
  });

  it('pings only from a live production site', async () => {
    const sent: string[] = [];
    const fake = (async (url: string) => {
      sent.push(url);
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const env = process.env.SHOP_ENV;
    try {
      process.env.SHOP_ENV = 'staging';
      sqlite.exec('UPDATE shop_settings SET live = 1');
      expect(await pingIndexNow(d1(sqlite), ['/'], fake)).toBe(false);
      process.env.SHOP_ENV = 'production';
      sqlite.exec('UPDATE shop_settings SET live = 0');
      expect(await pingIndexNow(d1(sqlite), ['/'], fake)).toBe(false);
      sqlite.exec('UPDATE shop_settings SET live = 1');
      expect(await pingIndexNow(d1(sqlite), ['/'], fake)).toBe(true);
      expect(sent).toEqual(['https://api.indexnow.org/IndexNow']);
    } finally {
      process.env.SHOP_ENV = env;
    }
  });
});
