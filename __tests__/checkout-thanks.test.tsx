// Back on Pricing after Stripe's Checkout page (lib/billing-stripe.ts): a paid one lands with ?thanks=1 and
// must say what was received and what has not happened yet; a cancelled one lands with nothing and must look
// exactly as the page always did.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/makers-menu', () => ({ makersLink: async () => false }));

import { setSiteKey } from '@/lib/site';
import CustomPage from '@/app/[slug]/page';

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
});

/** The Pricing page as a visitor gets it, for the query Stripe sends back: its markup, and its words with the tags taken off. */
async function pricing(query: Record<string, string>) {
  setSiteKey('showcase');
  const el = await CustomPage({ params: Promise.resolve({ slug: 'pricing' }), searchParams: Promise.resolve(query) });
  const html = renderToStaticMarkup(el);
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&apos;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return { html, text };
}

describe('back from Checkout', () => {
  it('with thanks=1: says what Stripe received, that the plan is not on yet, and what to do if it does not arrive', async () => {
    const { html, text } = await pricing({ thanks: '1' });
    expect(text).toContain('Thank you. If you have just paid, Stripe has your payment and your new subscription.');
    expect(text).toContain('The plan is not switched on yet.');
    expect(text).toContain('Stripe tells us when the subscription starts, usually within a minute');
    expect(text).toContain('the site stays as it was');
    expect(text).toContain('If it has not changed after an hour, write to support@lefthanddev.com');
    expect(html).toContain('href="mailto:support@lefthanddev.com"');
    // Honest about timing: it must not say the plan is already on.
    expect(text).not.toMatch(/plan is active|is now active|you are all set|switched on already/i);
  });

  it('without it, or with anything else: the page is exactly as it always was, and quiet', async () => {
    const plain = await pricing({});
    expect(plain.text).not.toContain('Thank you.');
    expect(plain.text).not.toContain('support@lefthanddev.com');
    expect(plain.text).toContain('A quote to build it, a plan to host it.');
    // Only Stripe's own ?thanks=1 shows it: a cancelled checkout comes back with no query at all.
    expect((await pricing({ thanks: 'yes' })).html).toBe(plain.html);
  });
});
