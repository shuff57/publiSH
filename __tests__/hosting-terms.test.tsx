// publiSH's hosting terms (lib/hosting-terms.ts, app/terms/page.tsx on publiSH's own site): the numbers come
// from where they are decided, the page cannot go public while a choice is still in [brackets], and until
// then only the signed-in owner can read it.
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let cookieHeader = '';
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_NOT_FOUND' });
  },
}));
// termsPublic is spied on so the "ready and live" page can be shown without the real, still-bracketed text.
vi.mock('@/lib/hosting-terms', async (orig) => {
  const m = await orig<typeof import('@/lib/hosting-terms')>();
  return { ...m, termsPublic: vi.fn(m.termsPublic) };
});

const terms = await import('@/lib/hosting-terms');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate, showcaseSitemap } = await import('@/lib/showcase');
const { LAPSE_GRACE_DAYS, LAPSE_HOLD_DAYS } = await import('@/lib/billing');
const { HOSTING_MONTHLY, hostingPrice } = await import('@/lib/hosting-plans');
const page = await import('@/app/terms/page');

const SESSION = 's'.repeat(48);
const render = async () => renderToStaticMarkup((await page.default({})) as ReactElement);
const allText = (t = terms.HOSTING_TERMS) => JSON.stringify(t);
/** The terms with every [bracketed choice] filled in, as the owner would leave them (each text on its own, not the JSON around them). */
const fill = (s: string) => s.replace(/\[[^\]]+\]/g, 'DECIDED');
const filledIn = (): typeof terms.HOSTING_TERMS => ({
  updated: fill(terms.HOSTING_TERMS.updated),
  sections: terms.HOSTING_TERMS.sections.map((s) => ({
    heading: fill(s.heading),
    blocks: s.blocks.map((b) => ('p' in b ? { p: fill(b.p) } : { ul: b.ul.map(fill) })),
  })),
});

beforeEach(async () => {
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_TERMS', '');
  cookieHeader = '';
  vi.mocked(terms.termsPublic).mockImplementation(((await vi.importActual<typeof import('@/lib/hosting-terms')>('@/lib/hosting-terms')).termsPublic) as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey('3d4u');
});

describe('what the terms say', () => {
  it('takes its numbers from where they are decided, so the page cannot drift from the board', () => {
    const t = allText();
    expect(t).toContain(`Site $${HOSTING_MONTHLY.site} a month or Shop $${HOSTING_MONTHLY.shop} a month`);
    expect(t).toContain(`$${hostingPrice('site', 'year')} or $${hostingPrice('shop', 'year')} a year`);
    expect(t).toContain(`You have ${LAPSE_GRACE_DAYS} days from the first failed payment`);
    expect(t).toContain(`a further ${LAPSE_HOLD_DAYS} days the site is taken down`);
    expect(t).toContain('two calendar months');
    expect(t).toContain('Stripe emails you with a link to update your card');
  });

  it('never promises what is not so: nothing is deleted, and nothing about a refund or liability is invented', () => {
    const t = allText();
    expect(t).toContain('never delete your pages, photos or products');
    // Each of these is the owner's call and stays a bracket.
    for (const choice of ['non-refundable once setup has started', 'Limit of liability', 'for how long', 'postal address']) expect(t).toContain(choice);
    expect(t).not.toMatch(/guarantee|money.?back|99\.\d%|uptime of/i);
  });
});

describe('it cannot go public while a choice is left', () => {
  it('the draft has choices left, and says which', () => {
    const left = terms.termsPlaceholders();
    expect(left.length).toBeGreaterThan(5);
    expect(left).toContain('[date]');
    expect(terms.termsReady()).toBe(false);
  });

  it('one bracket anywhere holds it back, even with the switch on', () => {
    expect(terms.termsPublic({ PUBLISH_TERMS: 'live' })).toBe(false);
    const almost = filledIn();
    almost.sections[2].blocks = [{ p: 'Still one [choice] to make.' }];
    expect(terms.termsPublic({ PUBLISH_TERMS: 'live' }, almost)).toBe(false);
    // The date is a bracket too.
    const noDate = filledIn();
    noDate.updated = '[date]';
    expect(terms.termsPublic({ PUBLISH_TERMS: 'live' }, noDate)).toBe(false);
  });

  it('complete but not switched on is still not public; complete and switched on is', () => {
    const done = filledIn();
    expect(terms.termsReady(done)).toBe(true);
    for (const v of [undefined, '', 'on', 'LIVE', 'true']) expect(terms.termsPublic({ PUBLISH_TERMS: v }, done), String(v)).toBe(false);
    expect(terms.termsPublic({ PUBLISH_TERMS: 'live' }, done)).toBe(true);
  });
});

describe('who can read /terms on publiSH', () => {
  it('nobody but the signed-in owner while it is a draft: a 404 for everyone else, even with the switch on', async () => {
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
    vi.stubEnv('PUBLISH_TERMS', 'live'); // the text still has brackets
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
    cookieHeader = 'something=else';
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
    // A session signed with another key is no session.
    cookieHeader = (await owner.ownerSessionCookie({ email: 'x@example.com' }, 'x'.repeat(48))).split(';')[0];
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('the signed-in owner sees the draft, marked as a draft, with how many choices are left', async () => {
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    const html = await render();
    expect(html).toContain('Hosting terms');
    expect(html).toContain('Draft: only you can see this page.');
    expect(html).toContain(`${terms.termsPlaceholders().length} choices left`);
    expect(html).toContain('PUBLISH_TERMS');
    expect(html).toContain('The free trial');
    expect(html).toContain('[amount, agreed with you for your site]');
  });

  it('once it is public everyone sees it, with no draft banner', async () => {
    vi.mocked(terms.termsPublic).mockReturnValue(true);
    const html = await render();
    expect(html).toContain('If a payment fails');
    expect(html).not.toContain('Draft: only you');
  });

  it('is never indexed or in the sitemap while a draft, and is reachable through publiSH’s gate', () => {
    expect(page.generateMetadata()).toMatchObject({ title: 'Hosting terms', robots: { index: false, follow: false } });
    vi.mocked(terms.termsPublic).mockReturnValue(true);
    expect(page.generateMetadata().robots).toBeUndefined();
    expect(showcaseAllows('/terms')).toBe(true);
    expect(showcaseSitemap()).not.toContain('/terms');
    // The gate lets a GET through to the page, which then decides.
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/terms'))).toBeNull();
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/terms', { method: 'POST' }))?.status).toBe(405);
  });

  it('a hosted site’s own /terms is unchanged', () => {
    setSiteKey('3d4u');
    expect(page.generateMetadata()).toEqual({ title: 'Terms' });
  });
});
