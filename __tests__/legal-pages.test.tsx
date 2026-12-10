// The shop's own policy pages (shipping, returns, terms, accessibility) as a reader sees them. 4U3D's are
// its own words: each must read exactly as its saved copy (__tests__/fixtures/<page>-4u3d.txt).
// UPDATE_LEGAL_FIXTURES=1 rewrites the copies, only for a change 4U3D's owner agreed to.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const PAGES = {
  shipping: (await import('@/app/shipping/page')).default,
  returns: (await import('@/app/returns/page')).default,
  terms: (await import('@/app/terms/page')).default,
  accessibility: (await import('@/app/accessibility/page')).default,
};
const { setSiteKey } = await import('@/lib/site');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('3d4u');
});
afterEach(() => {
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

/** LeftHandDev sign-in is on where its two secrets are set (4U3D's production Worker has them). */
const lhdOn = () => {
  vi.stubEnv('AUTH_LHD_ID', 'id');
  vi.stubEnv('AUTH_LHD_SECRET', 'secret');
};

/** One line per heading, paragraph and list item (as __tests__/privacy-policy.test.tsx). */
function text(el: ReactElement): string {
  return renderToStaticMarkup(el)
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<\/(p|li|h1|h2)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&rsquo;|&#x27;/g, (m) => (m === '&rsquo;' ? '’' : "'"))
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&middot;/g, '·')
    .replace(/&amp;/g, '&');
}

async function legalText(page: keyof typeof PAGES): Promise<string> {
  const el = (await PAGES[page]({})) as ReactElement<{ children: ReactElement }>;
  return text(el.props.children);
}

describe("4U3D's policy pages", () => {
  // Production has LeftHandDev sign-in on, and no Google.
  beforeEach(lhdOn);
  for (const page of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
    it(`${page} reads exactly as its saved copy`, async () => {
      const file = path.join(process.cwd(), `__tests__/fixtures/${page}-4u3d.txt`);
      const t = await legalText(page);
      if (process.env.UPDATE_LEGAL_FIXTURES === '1') writeFileSync(file, t);
      expect(t).toBe(readFileSync(file, 'utf8'));
    });
  }
});

/** 4U3D's own words that no other site may carry. */
const MAKER_WORDS = /piece|maker|bespoke|3D print|printed|printing|filament|seasonal menu|dark background/i;

describe('other sites get policies for what they are', () => {
  it('a shop with checkout (Example Studio) gets every page, all sales final, in its own words', async () => {
    setSiteKey('example');
    for (const page of ['shipping', 'returns', 'terms', 'accessibility'] as const) {
      const t = await legalText(page);
      expect(t, page).not.toMatch(MAKER_WORDS);
    }
    const terms = await legalText('terms');
    expect(terms).toContain('All sales are final');
    expect(terms).toContain('Products are available while they are listed');
    expect(terms).toContain('Reviews');
    expect(terms).not.toContain('Class bookings');
    expect(await legalText('returns')).toContain('within 7 days of delivery');
  });

  it('a candle shop that takes orders by message has no Shipping or Returns, and Terms say how to order and book', async () => {
    setSiteKey('testcandles');
    await expect(legalText('shipping')).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    await expect(legalText('returns')).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    const terms = await legalText('terms');
    expect(terms).not.toMatch(MAKER_WORDS);
    expect(terms).toContain('Test Candle Co. Soy candles, poured in small batches.');
    expect(terms).toContain('Payment and pickup are sorted out there. Message us on Instagram to order.');
    expect(terms).toContain('within 14 days of getting it');
    expect(terms).toContain('Class bookings');
    expect(terms).toContain('Payments on this site are processed by Stripe');
    expect(terms).not.toMatch(/Shipping and pickup|Returns|Reviews/);
    expect(terms).toContain('Last updated December 10, 2026');
    const a11y = await legalText('accessibility');
    expect(a11y).not.toMatch(MAKER_WORDS);
    expect(a11y).toContain('Photos of the products are visual.');
    expect(a11y).toContain("the payment form is Stripe’s");
  });

  it('a restaurant that takes orders by phone gets a food Terms with the allergen part left for its owner', async () => {
    setSiteKey('testdiner');
    await expect(legalText('shipping')).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    const terms = await legalText('terms');
    expect(terms).not.toMatch(MAKER_WORDS);
    expect(terms).toContain('Pickup and dine-in orders are taken by phone. Call to order: (555) 010-0199.');
    expect(terms).toContain('If something is wrong with your order, tell us as soon as you can');
    expect(terms).toContain('[Allergen and food-safety wording: written with Test Beer Garden before the site launches.]');
    expect(terms).not.toMatch(/Class bookings|Payments on this site|Reviews/);
    expect(terms).toContain('1 Test Street, Testville, CA 95000');
    const a11y = await legalText('accessibility');
    expect(a11y).toContain('Photos of the dishes are visual.');
    expect(a11y).not.toMatch(/payment form|dark background/);
  });
});

// The terms' Accounts part (owner, 2026-12-09): both sign-ins stay with no end date; signing in makes (or takes
// over) the account, so the old "creating an account" and "keep your password private" wording is gone. One
// wording in two components (4U3D's MakerTerms, every other site's ShopTerms).
describe('terms: accounts', () => {
  const OLD = /creating an account|keeping your password private|An account is optional\. You are responsible/;

  it('4U3D with LeftHandDev on: signing in is what agrees to the terms, and both sign-ins are named', async () => {
    lhdOn();
    const t = await legalText('terms');
    expect(t).toContain('By placing an order or signing in to an account you agree to them');
    expect(t).toContain('You can sign in with a LeftHandDev account, with an email and a password you set on this site, or in any other way the sign-in page offers.');
    expect(t).toContain('LeftHandDev is a separate service run by Left Hand Dev, our host, with its own terms and privacy policy, which apply to that account; these terms cover only what you do here. LeftHandDev accounts are for people 13 or older.');
    expect(t).toContain('You are responsible for keeping your sign-in details private, including any password you set here.');
    expect(t).toContain('That does not delete any account you use to sign in elsewhere, and we cannot delete an account while an order is in progress.');
    expect(t).not.toMatch(OLD);
    expect(t).not.toMatch(/for now|for a little longer|until further notice|will end/i);
  });

  it('a site without LeftHandDev never names it in the terms', async () => {
    for (const key of ['3d4u', 'example', 'testcandles', 'testdiner']) {
      setSiteKey(key);
      const t = await legalText('terms');
      expect(t, key).not.toMatch(/LeftHandDev/);
      expect(t, key).toContain('You can sign in with an email and a password you set on this site, or in any other way the sign-in page offers.');
      expect(t, key).toContain('signing in to an account you agree to them');
      expect(t, key).not.toMatch(OLD);
    }
  });

  it('every other site gets the same account wording (ShopTerms), and its agree line says signing in', async () => {
    lhdOn();
    setSiteKey('example');
    const t = await legalText('terms');
    expect(t).toMatch(/By placing an order or signing in to an account you agree to them/);
    expect(t).toContain('LeftHandDev is a separate service run by Left Hand Dev, our host');
    expect(t).toContain('The first time you sign in, we make your account here, or take over the record made at checkout');
    expect(t).not.toMatch(OLD);
    // A site that takes bookings lists that too, and still says signing in.
    setSiteKey('testcandles');
    expect(await legalText('terms')).toMatch(/By .*(booking a class).* or signing in to an account you agree to them/);
  });

  it('the terms show their own date, and the pages that did not change keep theirs', async () => {
    expect(await legalText('terms')).toContain('Last updated December 10, 2026');
    expect(await legalText('accessibility')).toContain('Last updated November 27, 2026');
    expect(await legalText('shipping')).toContain('Last updated November 27, 2026');
    expect(await legalText('returns')).toContain('Last updated November 27, 2026');
  });

  it('without termsUpdated the terms fall back to the site’s `updated` date', async () => {
    const { SITES } = await import('@/lib/sites');
    const legal = (SITES as Record<string, { legal: object }>).testdiner.legal as { termsUpdated?: string };
    const saved = legal.termsUpdated;
    delete legal.termsUpdated;
    try {
      setSiteKey('testdiner');
      expect(await legalText('terms')).toContain('Last updated December 8, 2026');
    } finally {
      legal.termsUpdated = saved;
    }
  });
});
