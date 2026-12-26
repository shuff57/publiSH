// A site provisioned without a build gets its SiteConfig from the Worker's SITE_CONFIG var (JSON) instead of
// lib/sites.ts. It must fail closed: a bad or missing config throws, it never serves 4U3D's name and legal
// details, and it can never take the place of a built-in site.
import { afterEach, describe, expect, it } from 'vitest';
import { SITES } from '@/lib/sites';
import { TEST_SITES } from './helpers/test-sites';
import { publicSite, setSiteKey, site, siteKey } from '@/lib/site';
import { parseRuntimeSiteConfig, RUNTIME_TEMPLATE_KEYS } from '@/lib/site-config';
import { TEMPLATES } from '@/components/site-sections/templates';

const good = {
  key: 'tryout-a1',
  name: 'Tryout Studio',
  description: 'A throwaway site made without a build.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Tryout Studio' },
  emailTagline: 'Made without a build',
  contactForm: null,
  contactFields: [],
  businessKind: 'shops',
  homeTemplate: 'shop',
  footerTagline: 'Made without a build',
  legal: {
    businessName: 'Tryout Studio',
    supportEmail: 'hello@example.com',
    mailingAddress: '[Mailing address: city, CA ZIP]',
    damageReportDays: 14,
    inStockShipDays: 3,
    pickupHoldDays: 30,
    siteUrl: 'https://tryout-a1.your-account.workers.dev',
    updated: 'December 9, 2026',
  },
};
const json = (o: unknown) => JSON.stringify(o);

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
  globalThis.__SITE_CONFIG__ = undefined;
  delete process.env.SITE;
});

describe('runtime site config', () => {
  it('serves the runtime site when SITE and SITE_CONFIG agree', () => {
    setSiteKey('tryout-a1', json(good));
    expect(siteKey()).toBe('tryout-a1');
    expect(site().name).toBe('Tryout Studio');
    expect(site().legal.supportEmail).toBe('hello@example.com');
    expect(publicSite().key).toBe('tryout-a1');
  });

  it('leaves built-in sites exactly as they were when there is no SITE_CONFIG', () => {
    setSiteKey(undefined, undefined);
    expect(siteKey()).toBe('4u3d');
    setSiteKey('testcandles', '');
    expect(site().name).toBe(TEST_SITES.testcandles.name);
  });

  it('throws on malformed JSON, never falling back to 4U3D', () => {
    expect(() => setSiteKey('tryout-a1', '{not json')).toThrow(/SITE_CONFIG/);
    expect(() => site()).toThrow();
  });

  it('throws when SITE_CONFIG is set but SITE is missing or different', () => {
    expect(() => setSiteKey(undefined, json(good))).toThrow(/SITE/);
    expect(() => setSiteKey('other-site', json(good))).toThrow(/SITE/);
  });

  it('throws when SITE names an unknown site and there is no SITE_CONFIG', () => {
    expect(() => setSiteKey('tryout-a1', undefined)).toThrow(/Unknown SITE/);
  });

  it('refuses a key that is a built-in site, so a var can never override one', () => {
    for (const key of Object.keys(SITES)) {
      expect(() => setSiteKey(key, json({ ...good, key }))).toThrow(/built-in/);
    }
    expect(() => parseRuntimeSiteConfig(json({ ...good, key: '4u3d' }))).toThrow(/built-in/);
  });

  it('refuses keys that are not DNS safe', () => {
    for (const key of ['', 'A-b', 'a', 'x--y', 'staging', 'a-staging', '-ab', 'ab-', 'a.b']) {
      expect(() => parseRuntimeSiteConfig(json({ ...good, key }))).toThrow();
    }
  });

  it('refuses platform-only fields on a provisioned site', () => {
    expect(() => parseRuntimeSiteConfig(json({ ...good, showcase: true }))).toThrow(/showcase/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, publishLogin: true }))).toThrow(/publishLogin/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, previousHosts: ['x.example.com'] }))).toThrow(/previousHosts/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, otherPaths: ['/signup'] }))).toThrow(/otherPaths is not allowed on a provisioned site/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, icons: { svg: '/api/images/products/x/icon.svg' } }))).toThrow(/icons is not allowed on a provisioned site/);
    // A domain on publiSH's own zone is set in a built-in site's config only (lib/site-domain.ts PUBLIC_DOMAINS).
    expect(() => parseRuntimeSiteConfig(json({ ...good, publicDomain: 'lefthanddev.com' }))).toThrow(/publicDomain is not allowed on a provisioned site/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, businessKind: 'platform' }))).toThrow(/businessKind/);
  });

  it('refuses values that point at another site or at 4U3D', () => {
    expect(() => parseRuntimeSiteConfig(json({ ...good, homeTemplate: null }))).toThrow(/homeTemplate/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, homeTemplate: 'no-such-template' }))).toThrow(/homeTemplate/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, contactForm: '3d4u' }))).toThrow(/contactForm/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, contactForm: 'testcandles' }))).toThrow(/contactForm/);
    expect(parseRuntimeSiteConfig(json({ ...good, contactForm: 'tryout-a1' })).contactForm).toBe('tryout-a1');
    expect(() => parseRuntimeSiteConfig(json({ ...good, shopWords: 'menu' }))).toThrow(/shopWords/);
    expect(parseRuntimeSiteConfig(json({ ...good, shopWords: 'food' })).shopWords).toBe('food');
  });

  it('keeps its template list equal to the editor\'s templates', () => {
    expect([...RUNTIME_TEMPLATE_KEYS].sort()).toEqual(TEMPLATES.map((t) => t.key).sort());
  });

  it('counts the size limit in bytes, not characters', () => {
    const wide = { ...good, description: 'é'.repeat(2400) }; // 2400 characters, 4800 bytes
    expect(() => parseRuntimeSiteConfig(json(wide))).toThrow(/bytes/);
  });

  it('refuses logos for now (they would point into the shared bundle)', () => {
    expect(() => parseRuntimeSiteConfig(json({ ...good, logo: { src: '/brand/x.svg', width: 1, height: 1, recolor: false } }))).toThrow(/logo/);
  });

  it('checks required fields and types', () => {
    for (const bad of [
      { ...good, name: '' },
      { ...good, name: 5 },
      { ...good, emailFrom: { email: 'not-an-email', name: 'x' } },
      { ...good, businessKind: 'banking' },
      { ...good, contactFields: 'no' },
      { ...good, legal: { ...good.legal, siteUrl: 'http://insecure.example.com' } },
      { ...good, legal: { ...good.legal, damageReportDays: 'soon' } },
      { ...good, legal: undefined },
      null,
      [],
      'text',
    ]) {
      expect(() => parseRuntimeSiteConfig(json(bad))).toThrow();
    }
  });

  it('refuses unknown fields, so a new SiteConfig field can never be silently dropped', () => {
    expect(() => parseRuntimeSiteConfig(json({ ...good, sneaky: 'x' }))).toThrow(/unknown field "sneaky"/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, legal: { ...good.legal, extra: 1 } }))).toThrow(/unknown legal field/);
  });

  it('accepts the terms date on its own, and refuses an empty one', () => {
    const withTerms = parseRuntimeSiteConfig(json({ ...good, legal: { ...good.legal, termsUpdated: 'December 10, 2026' } }));
    expect(withTerms.legal.termsUpdated).toBe('December 10, 2026');
    expect(withTerms.legal.updated).toBe('December 9, 2026');
    // Missing stays missing, so the terms show `updated`.
    expect(parseRuntimeSiteConfig(json(good)).legal.termsUpdated).toBeUndefined();
    expect(() => parseRuntimeSiteConfig(json({ ...good, legal: { ...good.legal, termsUpdated: ' ' } }))).toThrow(/legal.termsUpdated/);
  });

  it('accepts classes, a time zone and the moody photo tone', () => {
    const cfg = parseRuntimeSiteConfig(json({ ...good, classes: true, timeZone: 'America/Chicago', photoTone: 'moody' }));
    expect(cfg.classes).toBe(true);
    expect(cfg.timeZone).toBe('America/Chicago');
    expect(cfg.photoTone).toBe('moody');
    expect(() => parseRuntimeSiteConfig(json({ ...good, timeZone: 'Mars/Base' }))).toThrow(/timeZone/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, photoTone: 'neon' }))).toThrow(/photoTone/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, classes: 'yes' }))).toThrow(/classes/);
  });

  it('accepts stageFromBoard only as true, and the provisioning script sets it together with STAGE_FROM', async () => {
    expect(parseRuntimeSiteConfig(json({ ...good, stageFromBoard: true })).stageFromBoard).toBe(true);
    expect(() => parseRuntimeSiteConfig(json({ ...good, stageFromBoard: false }))).toThrow(/stageFromBoard/);
    expect(() => parseRuntimeSiteConfig(json({ ...good, stageFromBoard: 'yes' }))).toThrow(/stageFromBoard/);
    const src = (await import('node:fs')).readFileSync('scripts/provision-site.ts', 'utf8');
    expect(src).toMatch(/stageFromBoard: true/);
    expect(src).toMatch(/^STAGE_FROM = "publish"$/m);
  });

  it('accepts contactPath only as /contact (lib/contact-path.ts)', () => {
    expect(parseRuntimeSiteConfig(json({ ...good, contactPath: '/contact' }))).toMatchObject({ contactPath: '/contact' });
    for (const bad of ['/custom', '/contact/', '/elsewhere', 'https://evil.example/contact', 1, null]) {
      expect(() => parseRuntimeSiteConfig(json({ ...good, contactPath: bad })), String(bad)).toThrow(/contactPath/);
    }
    expect('contactPath' in parseRuntimeSiteConfig(json(good))).toBe(false);
  });

  it('knows every field SiteConfig has today (a new one must be decided here)', () => {
    const known = new Set(Object.keys(good).concat(['contactButton', 'contactPath', 'contactCopy', 'contactServiceNote', 'aiCredits', 'shopWords', 'orderBy', 'photoTone', 'classes', 'timeZone', 'stageFromBoard', 'noShop', 'previewHomes']));
    const platformOnly = new Set(['showcase', 'publishLogin', 'previousHosts', 'icons', 'publicDomain', 'otherPaths', 'previousKeys', 'stableKey', 'adminGroup', 'storefront', 'contactIntro', 'shippingNote']);
    const seen = new Set<string>();
    for (const s of Object.values(SITES)) for (const k of Object.keys(s)) seen.add(k);
    for (const k of seen) expect(known.has(k) || platformOnly.has(k), `SiteConfig field "${k}" is not decided in lib/site-config.ts`).toBe(true);
  });

  it('fits well inside the 5 KB limit for one Worker variable', () => {
    expect(json(good).length).toBeLessThan(2500);
    for (const s of Object.values(SITES)) expect(json(s).length).toBeLessThan(5000);
  });

  it('switching between Workers in tests does not leak the previous site', () => {
    setSiteKey('tryout-a1', json(good));
    setSiteKey(undefined, undefined);
    expect(siteKey()).toBe('4u3d');
  });
});
