// The platform runs one Worker per site with the same build; the Worker's SITE var picks the site
// (lib/site.ts). A Worker without the var must behave exactly like 4U3D did before, and a typo must
// fail loudly instead of quietly showing 4U3D's name and legal details on another site.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SITES } from '@/lib/sites';
import { isDropStore } from '@/lib/storefront';
import { publicSite, setSiteKey, site, siteKey } from '@/lib/site';
import { LEGAL } from '@/lib/legal';

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
  delete process.env.SITE;
});

describe('which site this Worker is', () => {
  it('is 4U3D when SITE is not set, with the same details as before', () => {
    expect(siteKey()).toBe('4u3d');
    expect(site().name).toBe('4U3D');
    expect(site().emailFrom).toEqual({ email: 'orders@lefthanddev.com', name: '4U3D' });
    expect(LEGAL.businessName).toBe('4U3D');
    expect(LEGAL.supportEmail).toBe('4u3d@lefthanddev.com');
    expect(LEGAL.siteUrl).toBe('https://4u3d.lefthanddev.com');
    expect(LEGAL.damageReportDays).toBe(14);
    expect(site().businessKind).toBe('shops');
    // The site keeps no copy of contact messages (owner, 2026-12-10), so its privacy page promises none.
    expect(site().contactCopy).toBe(false);
  });

  it('the terms carry their own date on the shops (2026-12-12: review photos), never on publiSH', () => {
    for (const k of ['4u3d', 'example'] as const) {
      // A drop shop's terms also gained product reviews.
      expect(SITES[k].legal.termsUpdated, k).toBe(isDropStore(SITES[k]) ? 'December 21, 2026' : 'December 12, 2026');
    }
    expect((SITES.showcase.legal as { termsUpdated?: string }).termsUpdated).toBeUndefined();
  });

  it('follows the SITE var the Worker entry passes, on every read', () => {
    setSiteKey('example');
    expect(site().name).toBe('Example Studio');
    expect(LEGAL.businessName).toBe('Example Studio');
    expect(publicSite()).toMatchObject({ key: 'example', name: 'Example Studio' });
    setSiteKey(undefined);
    expect(LEGAL.businessName).toBe('4U3D');
    process.env.SITE = 'example';
    expect(siteKey()).toBe('example');
  });

  it('refuses a site it does not know', () => {
    expect(() => setSiteKey('jthread')).toThrow(/Unknown SITE "jthread"/);
    process.env.SITE = 'nope';
    globalThis.__SITE_KEY__ = undefined;
    expect(() => site()).toThrow(/Unknown SITE/);
  });

  it('every site has its own name, sender and address, and logos that exist', () => {
    for (const s of Object.values(SITES)) {
      expect(s.legal.siteUrl).toMatch(/^https:\/\//);
      for (const img of [s.logo, s.wordmark]) if (img) expect(statSync(join('public', img.src)).isFile(), img.src).toBe(true);
    }
    const names = Object.values(SITES).map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('the email shell and order emails carry the current site', async () => {
    setSiteKey('example');
    const { wrapHtml, textFooter, returnsUrl } = await import('@/lib/email/templates/_layout');
    const html = wrapHtml('<p>hi</p>', 'pre');
    expect(html).toContain('Example Studio');
    expect(html).not.toContain('4U3D');
    const { siteUrl } = SITES.example.legal;
    expect(textFooter()).toContain(siteUrl);
    expect(returnsUrl()).toBe(`${siteUrl}/returns`);
  });
});

describe('nothing site-specific is fixed at build time', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });
  const src = ['app', 'components', 'lib'].flatMap(files).map((p) => ({ p, s: readFileSync(p, 'utf8') }));

  it('client components never read the site on their own (they get it from the root layout)', () => {
    for (const { p, s } of src) {
      if (!s.startsWith("'use client'")) continue;
      // CART_TOTAL_NOTE / CHECKOUT_TOTAL_NOTE (plain text) and the PublicSite type are fine; LEGAL and site() are server side.
      expect(s, p).not.toMatch(/import \{[^}]*\bLEGAL\b[^}]*\} from '@\/lib\/legal'/);
      expect(s, p).not.toMatch(/^import \{[^}]*\} from '@\/lib\/site'/m);
    }
  });

  it('no "4U3D" left in what visitors see, outside the site list', () => {
    for (const { p, s } of src) {
      if (p.endsWith(join('lib', 'sites.ts')) || p.endsWith(join('site-sections', 'defaults.ts'))) continue;
      // Comments may name 4U3D; strings and JSX may not.
      const code = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
      expect(code, p).not.toMatch(/['"`>]\s*[^'"`<\n]*4U3D/);
      // The old name (the business is officially 4U3D) is gone everywhere visitors could see it.
      expect(code, p).not.toMatch(/['"`>]\s*[^'"`<\n]*3D4U/);
    }
  });

  it('the Stripe publishable key is read when the page is served, not baked into the build', () => {
    const checkout = readFileSync('app/checkout/page.tsx', 'utf8');
    expect(checkout).not.toContain('process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY');
    expect(readFileSync('lib/stripe.ts', 'utf8')).toMatch(/env\.STRIPE_PUBLISHABLE_KEY/);
  });
});

describe('enquiries stay with their own site', () => {
  it('the contact form uses the site’s own entry, and a site without one shows its email', () => {
    const embed = readFileSync('components/ContactEmbed.tsx', 'utf8');
    expect(embed).toContain('data-site={contactForm}');
    expect(embed).not.toContain('data-site="4u3d"');
    expect(SITES['4u3d'].contactForm).toBe('3d4u');
    expect(SITES.example.contactForm).toBeNull();
  });

  it('4U3D’s form asks exactly what it asked before (lhd-contact refuses anything else)', () => {
    expect(SITES['4u3d'].contactFields).toEqual([
      { name: 'topic', label: 'What is this about?', type: 'choice', required: true, options: ['A bespoke piece', 'A repair or replacement part', 'A question about an order', 'Something else'] },
      { name: 'budget', label: 'Budget', type: 'choice', options: ['Not sure yet', 'Under $50', '$50 to $150', '$150 to $300', 'Over $300'] },
      { name: 'needed', label: 'Needed by', type: 'date' },
    ]);
    expect(SITES['4u3d'].contactButton).toBe('Send to the maker');
    expect(SITES.example.contactFields).toEqual([]);
  });
});
