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
const { ADD_ONS, HOSTING_MONTHLY, SETUP_FEE, hostingPrice } = await import('@/lib/hosting-plans');
const { salesBandsText, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS, SHOP_SHARE_SALES, SHOP_SHARE_TIMING } = await import('@/lib/sales-share');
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
    blocks: s.blocks.map((b) => ('p' in b ? { p: fill(b.p) } : 'h3' in b ? { h3: fill(b.h3) } : { ul: b.ul.map(fill) })),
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
  setSiteKey('4u3d');
});

describe('what the terms say', () => {
  it('takes its numbers from where they are decided, so the page cannot drift from the board', () => {
    const t = allText();
    expect(t).toContain(`$${HOSTING_MONTHLY.site} a month or $${hostingPrice('site', 'year')} a year for a Site`);
    expect(t).toContain(`$${HOSTING_MONTHLY.shop} a month or $${hostingPrice('shop', 'year')} a year for a Shop`);
    expect(t).toContain(`You have ${LAPSE_GRACE_DAYS} days from the first failed payment`);
    expect(t).toContain(`a further ${LAPSE_HOLD_DAYS} days the site is taken down`);
    expect(t).toContain('two calendar months');
    expect(t).toContain('Stripe emails you with a link to update your card');
  });

  it('states the setup fees and add-on prices from lib/hosting-plans.ts, each marked one-time or monthly', () => {
    const t = allText();
    expect(t).toContain(`a one-time setup fee of $${SETUP_FEE.site} for a Site or $${SETUP_FEE.shop} for a Shop`);
    expect(t).toContain(`haSHtag $${ADD_ONS.hashtag.setup}, then $${ADD_ONS.hashtag.monthly} a month`);
    expect(t).toContain(`your own mail server $${ADD_ONS.mail.setup}, then $${ADD_ONS.mail.monthly} a month`);
    expect(t).toContain(`email newsletters $${ADD_ONS.newsletters.setup}, then $${ADD_ONS.newsletters.monthly} a month`);
    expect([ADD_ONS.newsletters.setup, ADD_ONS.newsletters.monthly]).toEqual([15, 3]);
    expect(t).toContain(`${ADD_ONS.google.name} $${ADD_ONS.google.setup}`);
    expect(t).not.toContain('[amount, agreed with you for your site]');
  });

  it('carries the setup help and add-ons agreement after "Your content and your domain", without the draft’s notes', () => {
    const headings = terms.HOSTING_TERMS.sections.map((s) => s.heading);
    expect(headings.indexOf('Setup help and add-ons')).toBe(headings.indexOf('Your content and your domain') + 1);
    const section = terms.HOSTING_TERMS.sections.find((s) => s.heading === 'Setup help and add-ons')!;
    const subheads = section.blocks.flatMap((b) => ('h3' in b ? [b.h3] : []));
    expect(subheads).toEqual(['Setup help', 'Your accounts stay yours', 'haSHtag (social posting add-on)', 'Email newsletters (add-on)', 'Your own mail server (add-on)', 'SEO tracking (add-on)', 'What we can’t promise', 'Stopping an add-on']);
    const t = JSON.stringify(section);
    for (const s of ['within 7 days', 'keep backups for 14 days', 'delete the server 30 days later', 'There’s no limit on questions']) expect(t).toContain(s);
    expect(t).not.toMatch(/Notes for the owner|\*\*/);
    // The owner's open choices in it stay brackets, so they still hold the page back.
    expect(t).toContain('on our hosting account with OVHcloud.');
  });

  it('carries the choices the owner settled on 2026-12-10', () => {
    const t = allText();
    expect(t).toContain('refundable until setup starts, which is the setup call with you, and non-refundable after that');
    expect(t).toContain('we keep your content for one year');
    expect(t).toContain(`or by emailing ${terms.SUPPORT_EMAIL}. You choose: keep the site live to the end of the period you have paid for, or stop it now and get back the unused days.`);
    expect(t).toContain('You choose: keep it to the end of the month you’ve paid for, or stop it now and get back the unused days.');
    expect(t).toContain('at least 30 days before they apply to you');
    // The owner types their legal name and address; the code never fills them in.
    const contact = terms.HOSTING_TERMS.sections.find((s) => s.heading === 'Contact')!;
    expect(contact.blocks).toEqual([{ p: `[Your legal name], doing business as LeftHandDev, [postal address], ${terms.SUPPORT_EMAIL}.` }]);
    expect(terms.SUPPORT_EMAIL).toBe('support@lefthanddev.com');
    for (const gone of ['[email address]', '[number of]', '[Business name]', '[for how long', '[non-refundable', '[Whether the site stays live', '[with notice until']) expect(t).not.toContain(gone);
  });

  it('carries the second set of choices the owner settled on 2026-12-10', () => {
    const t = allText();
    expect(t).toContain('The free two months do not start over: you have used your trial.');
    expect(t).toContain('bring the site back by paying only for the new month. The unpaid months before it are forgiven.');
    expect(t).toContain('as a zip of your pages, photos and product list, available for one year.');
    expect(t).toContain('harms others, and we’ll tell you why first, unless the law stops us.');
    expect(t).toContain('A domain we register for you is always registered in your name.');
    // What is left is exactly the owner's: the date (the go-public day), name and address.
    expect(terms.termsPlaceholders()).toEqual(['[date]', '[Your legal name]', '[postal address]']);
  });

  it('carries the AI promise next to "You own your content", and says Ask AI keeps nothing (decided 2026-12-11)', () => {
    const own = terms.HOSTING_TERMS.sections.find((s) => s.heading === 'Your content and your domain')!;
    const items = own.blocks.flatMap((b) => ('ul' in b ? b.ul : []));
    expect(items).toContain('We don’t train AI on your work, and we don’t sell or license it to anyone for that.');
    expect(items).toContain('If you use Ask AI in your admin, what you send goes to our AI provider only to do that task, with a no-keep, no-training setting.');
    // Honest, not absolute: no promise that scraping can never happen.
    expect(allText()).not.toMatch(/\bnever\b[^.]*\b(AI|scrap|crawl)/i);
  });

  it('lists no Meta app among the client’s accounts: everyone uses the one LeftHandDev app (owner 2026-12-13)', () => {
    const section = terms.HOSTING_TERMS.sections.find((s) => s.heading === 'Setup help and add-ons')!;
    const at = section.blocks.findIndex((b) => 'h3' in b && b.h3 === 'Your accounts stay yours');
    const accounts = section.blocks[at + 1] as { ul: string[] };
    expect(accounts.ul[0]).toBe('Every account set up with you is in your name: your Google Business Profile, Facebook Page, Instagram, your haSHtag workspace, and your email domain.');
    expect(allText()).not.toMatch(/developer app|Meta app/i);
  });

  it('says haSHtag’s AI is off unless the client adds their own AI provider key (owner 2026-12-13)', () => {
    const section = terms.HOSTING_TERMS.sections.find((s) => s.heading === 'Setup help and add-ons')!;
    const at = section.blocks.findIndex((b) => 'h3' in b && b.h3 === 'haSHtag (social posting add-on)');
    const hashtag = section.blocks[at + 1] as { ul: string[] };
    expect(hashtag.ul).toContain('In haSHtag, AI is off unless you add your own AI provider key; then what you ask about goes to that provider under your account and its terms.');
    // The Ask AI promise for the admin is unchanged.
    expect(allText()).toContain('If you use Ask AI in your admin, what you send goes to our AI provider only to do that task, with a no-keep, no-training setting.');
  });

  it('keeps the date a bracket: it is the go-public day, and no client has agreed to the draft yet, so no change notice is owed', () => {
    expect(terms.HOSTING_TERMS.updated).toBe('[date]');
  });

  it('never promises what is not so: nothing is deleted, and nothing about a refund or liability is invented', () => {
    const t = allText();
    expect(t).toContain('never delete your pages, photos or products');
    // Each of these is still the owner's call and stays a bracket.
    for (const choice of ['[Your legal name]', '[postal address]', '[date]']) expect(terms.termsPlaceholders().join(' ')).toContain(choice);
    // Settled 2026-12-11: liability capped at 12 months' fees, stated once, and the add-ons list points to it.
    expect(t).toContain('the most we owe you for anything that goes wrong is what you paid us in the 12 months before it happened');
    expect(t).toContain('Nothing here limits liability that cannot be limited by law.');
    expect(t.match(/the most we owe you/g)).toHaveLength(1);
    expect(t).toContain('covers setup help and add-ons too.');
    // Settled 2026-12-11: no uptime figure, and no fixed time to fix.
    expect(t).toContain('fix problems we cause as soon as we can.');
    expect(t).toContain('We aim to keep it running, but we cannot promise that it will never go down');
    // "Tools don’t guarantee results" is the one allowed use of the word: it says the opposite of a promise.
    expect(t.replaceAll('don’t guarantee', '')).not.toMatch(/guarantee|money.?back|99\.\d%|uptime of/i);
  });
});

describe('it cannot go public while a choice is left', () => {
  it('the draft has choices left, and says which', () => {
    const left = terms.termsPlaceholders();
    expect(left.length).toBeGreaterThan(0);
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
    expect(html).toContain(`a one-time setup fee of $${SETUP_FEE.site} for a Site`);
    expect(html).toContain('<h3>Your accounts stay yours</h3>');
    expect(html).toContain('[Your legal name]');
    expect(html).toContain('The Site plan takes no share');
    expect(html).toContain('collection starts when your shop joins Stripe Connect');
    for (const part of [salesBandsText(), SHOP_SHARE_SALES, SHOP_SHARE_TIMING, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS]) {
      expect(html).toContain(part);
    }
  });

  it('once it is public everyone sees it, with no draft banner', async () => {
    vi.mocked(terms.termsPublic).mockReturnValue(true);
    const html = await render();
    expect(html).toContain('If a payment fails');
    expect(html).not.toContain('Draft: only you');
  });

  it('is never indexed or in the sitemap while a draft, and is reachable through publiSH’s gate', async () => {
    expect(await page.generateMetadata()).toMatchObject({ title: 'Hosting terms', robots: { index: false, follow: false } });
    vi.mocked(terms.termsPublic).mockReturnValue(true);
    expect((await page.generateMetadata()).robots).toBeUndefined();
    expect(showcaseAllows('/terms')).toBe(true);
    expect(showcaseSitemap()).not.toContain('/terms');
    // The gate lets a GET through to the page, which then decides.
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/terms'))).toBeNull();
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/terms', { method: 'POST' }))?.status).toBe(405);
  });

  it('a hosted site’s own /terms is unchanged', async () => {
    setSiteKey('4u3d');
    expect(await page.generateMetadata()).toEqual({ title: 'Terms' });
  });
});
