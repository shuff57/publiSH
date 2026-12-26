// The Pricing page's lists (components/showcase/pricing-lists.ts, owner 2026-12-12): what every plan includes, the
// add-ons grouped by goal with the ready ones first, and one example total from lib/hosting-plans.ts.
// The readiness maps below are made up, to test the order and the fallback without changing lib/hosting-plans.ts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PlanTable from '@/components/showcase/PlanTable';
import { ADD_ON_GROUPS, EVERY_PLAN_INCLUDES, addOnGroups, addOnOrder, includedText, pricingExample } from '@/components/showcase/pricing-lists';
import { PUBLISH_PAGES } from '@/components/showcase/publish-pages';
import { ADD_ONS, ADD_ON_READY, HOSTING_MONTHLY, SETUP_FEE, type AddOn } from '@/lib/hosting-plans';

const ALL = Object.keys(ADD_ONS) as AddOn[];
const readyOnly = (...on: AddOn[]) => Object.fromEntries(ALL.map((a) => [a, on.includes(a)])) as Record<AddOn, boolean>;
const text = () =>
  renderToStaticMarkup(<PlanTable />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&apos;/g, '’')
    .replace(/\s+/g, ' ');

describe('add-on groups', () => {
  it('puts every add-on in exactly one group, under the owner’s goals', () => {
    expect(ADD_ON_GROUPS.map((g) => g.title)).toEqual(['Get found', 'Keep in touch', 'Social', 'Privacy']);
    expect(ADD_ON_GROUPS.flatMap((g) => g.addOns).sort()).toEqual([...ALL].sort());
    expect(ADD_ON_GROUPS.find((g) => g.title === 'Get found')?.addOns.sort()).toEqual(['google', 'seo']);
    expect(ADD_ON_GROUPS.find((g) => g.title === 'Keep in touch')?.addOns).toEqual(['newsletters']);
    expect(ADD_ON_GROUPS.find((g) => g.title === 'Social')?.addOns).toEqual(['hashtag']);
    expect(ADD_ON_GROUPS.find((g) => g.title === 'Privacy')?.addOns).toEqual(['mail']);
  });

  it('lists ready add-ons before Coming soon ones, within each group and overall', () => {
    const readyFirst = (f: boolean[]) => f.indexOf(false) === -1 || f.lastIndexOf(true) < f.indexOf(false);
    for (const ready of [ADD_ON_READY, readyOnly(), readyOnly('mail'), readyOnly('seo', 'hashtag'), readyOnly('google', 'hashtag'), readyOnly(...ALL)]) {
      const why = JSON.stringify(ready);
      expect([...addOnOrder(ready)].sort(), why).toEqual([...ALL].sort());
      // Within each group, ready first.
      for (const g of addOnGroups(ready)) expect(readyFirst(g.addOns.map((a) => ready[a])), why).toBe(true);
      // Overall, every group with something to buy comes before every group of only Coming soon.
      expect(readyFirst(addOnGroups(ready).map((g) => g.addOns.some((a) => ready[a]))), why).toBe(true);
      // So the section always opens with a ready add-on when there is one.
      if (ALL.some((a) => ready[a])) expect(ready[addOnOrder(ready)[0]], why).toBe(true);
    }
    // Today: everything ready comes before everything Coming soon.
    const today = addOnOrder().map((a) => ADD_ON_READY[a]);
    expect(readyFirst(today)).toBe(true);
  });

  it('moves a group with a ready add-on up, and keeps the owner’s order otherwise', () => {
    expect(addOnGroups(readyOnly()).map((g) => g.title)).toEqual(['Get found', 'Keep in touch', 'Social', 'Privacy']);
    expect(addOnGroups(readyOnly('mail')).map((g) => g.title)).toEqual(['Privacy', 'Get found', 'Keep in touch', 'Social']);
    expect(addOnGroups(readyOnly('hashtag', 'newsletters')).map((g) => g.title)).toEqual(['Keep in touch', 'Social', 'Get found', 'Privacy']);
    // Inside Get found, SEO tracking comes first when only it is ready.
    expect(addOnGroups(readyOnly('seo'))[0]).toEqual({ title: 'Get found', addOns: ['seo', 'google'] });
  });

  it('draws the groups on the page in that order, with the ready add-on first', () => {
    const t = text();
    const at = (s: string) => t.indexOf(s);
    const titles = addOnGroups().map((g) => g.title);
    for (let i = 1; i < titles.length; i++) expect(at(` ${titles[i]} `), titles[i]).toBeGreaterThan(at(` ${titles[i - 1]} `));
    const first = addOnOrder()[0];
    expect(ADD_ON_READY[first]).toBe(true);
    for (const a of addOnOrder().slice(1)) expect(at(ADD_ONS[a].name)).toBeGreaterThan(at(ADD_ONS[first].name));
    expect(t.indexOf('Coming soon')).toBeGreaterThan(at(ADD_ONS[first].name));
  });
});

describe('the example total', () => {
  it('is a shop with SEO tracking today (the first ready add-on with a monthly price), from lib/hosting-plans.ts', () => {
    expect(pricingExample().addOn).toBe('seo');
    expect(pricingExample().text).toBe(
      `For example, a shop with SEO tracking: $${HOSTING_MONTHLY.shop + (ADD_ONS.seo.monthly ?? 0)} a month, plus a share of its sales, plus $${SETUP_FEE.shop + ADD_ONS.seo.setup} one time for setup.`
    );
  });

  it('lists Email newsletters with the add-ons on sale today, not Coming soon (owner, 2026-12-13)', () => {
    expect(ADD_ON_READY.newsletters).toBe(true);
    const order = addOnOrder();
    expect(order.indexOf('newsletters')).toBeLessThan(order.findIndex((a) => !ADD_ON_READY[a]));
    // With SEO tracking on sale too (2026-12-13), Get found and Keep in touch are both all on sale, so the owner's order
    // holds, and every add-on on sale is listed before every Coming soon one.
    expect(addOnGroups().map((g) => g.title)).toEqual(['Get found', 'Keep in touch', 'Social', 'Privacy']);
    expect(addOnOrder()).toEqual(['google', 'seo', 'newsletters', 'hashtag', 'mail']);
    const t = text();
    expect(t.indexOf(ADD_ONS.newsletters.name)).toBeLessThan(t.indexOf('Coming soon'));
  });

  it('adds a ready monthly add-on to a shop, from lib/hosting-plans.ts', () => {
    const e = pricingExample(readyOnly('seo'));
    expect(e.addOn).toBe('seo');
    expect(e.monthly).toBe(HOSTING_MONTHLY.shop + (ADD_ONS.seo.monthly ?? 0));
    expect(e.oneTime).toBe(SETUP_FEE.shop + ADD_ONS.seo.setup);
    expect(e.text).toBe(`For example, a shop with ${ADD_ONS.seo.name}: $${e.monthly} a month, plus a share of its sales, plus $${e.oneTime} one time for setup.`);
    expect(pricingExample(readyOnly('seo'), 'site').text).toBe(
      `For example, a site with ${ADD_ONS.seo.name}: $${HOSTING_MONTHLY.site + (ADD_ONS.seo.monthly ?? 0)} a month, plus $${SETUP_FEE.site + ADD_ONS.seo.setup} one time for setup.`
    );
  });

  it('never uses an add-on that is Coming soon', () => {
    expect(pricingExample(readyOnly()).addOn).toBeNull();
    for (const a of ALL) {
      const ready = readyOnly(...ALL.filter((x) => x !== a));
      const e = pricingExample(ready);
      expect(e.addOn).not.toBe(a);
      if (e.addOn) expect(ready[e.addOn]).toBe(true);
    }
    // And today's page: only a ready add-on, if any.
    const today = pricingExample();
    if (today.addOn) expect(ADD_ON_READY[today.addOn]).toBe(true);
  });

  it('uses a ready one-time add-on when no ready one has a monthly price (owner, 2026-12-12)', () => {
    const e = pricingExample(readyOnly('google'));
    expect(e.addOn).toBe('google');
    expect(ADD_ONS.google.monthly).toBeNull();
    expect(e.monthly).toBe(HOSTING_MONTHLY.shop);
    expect(e.oneTime).toBe(SETUP_FEE.shop + ADD_ONS.google.setup);
    expect(e.text).toBe(`For example, a shop with ${ADD_ONS.google.name}: $${HOSTING_MONTHLY.shop} a month, plus a share of its sales, plus $${SETUP_FEE.shop + ADD_ONS.google.setup} one time for setup.`);
    // A ready monthly one wins over a ready one-time one, so the example shows both kinds of charge.
    expect(pricingExample(readyOnly('google', 'mail')).addOn).toBe('mail');
  });

  it('falls back to a plan and its setup when no add-on is ready', () => {
    for (const plan of ['shop', 'site'] as const) {
      const e = pricingExample(readyOnly(), plan);
      const name = plan === 'shop' ? 'a shop' : 'a site';
      expect(e).toEqual({ plan, addOn: null, monthly: HOSTING_MONTHLY[plan], oneTime: SETUP_FEE[plan], text: `For example, ${name}: $${HOSTING_MONTHLY[plan]} a month${plan === 'shop' ? ', plus a share of its sales' : ''}, plus $${SETUP_FEE[plan]} one time for setup.` });
    }
  });

  it('shows one example on the page, after the add-ons, every price saying a month or one time', () => {
    const t = text();
    const e = pricingExample();
    expect(t.match(/For example/g)).toHaveLength(1);
    expect(t).toContain(e.text);
    for (const a of ALL) expect(t.indexOf('For example')).toBeGreaterThan(t.indexOf(ADD_ONS[a].name));
    for (const m of e.text.matchAll(/\$\d+/g)) expect(e.text.slice(m.index)).toMatch(/^\$\d+ (a month|one time)/);
  });
});

describe('every plan includes', () => {
  it('is short groups of built things, not a repeat of the Site card', () => {
    expect(EVERY_PLAN_INCLUDES.map((g) => g.title)).toEqual(['Get found', 'Keep customers', 'Sell and book', 'Share']);
    for (const g of EVERY_PLAN_INCLUDES) expect(g.items.length).toBeGreaterThan(0);
    const all = EVERY_PLAN_INCLUDES.flatMap((g) => g.items.map((i) => i.text)).join(' | ');
    // The old three, already on the Site card, are gone.
    for (const old of ['Your own domain', 'The editor', 'A contact form']) expect(all).not.toContain(old);
    // No prices in this copy: those live in lib/hosting-plans.ts.
    expect(all).not.toMatch(/\$\d/);
  });

  it('marks the shop-only and on-request items', () => {
    expect(includedText([{ text: 'Discount codes', note: 'shops' }, { text: 'Contacts' }, { text: 'Lessons', note: 'on request' }])).toBe('Discount codes (shops)\nContacts\nLessons (on request)');
    const sell = EVERY_PLAN_INCLUDES.find((g) => g.title === 'Sell and book');
    expect(sell?.items.find((i) => i.text === 'Discount codes')?.note).toBe('shops');
    // Classes are switched on per site (lib/sites.ts `classes`), so the page says "on request" (owner, 2026-12-12).
    expect(sell?.items.find((i) => i.text.startsWith('Class bookings'))?.note).toBe('on request');
  });

  it('leaves out what is off by default, not deployed, or an add-on', () => {
    const all = EVERY_PLAN_INCLUDES.flatMap((g) => g.items.map((i) => i.text.toLowerCase())).join(' | ');
    for (const out of ['ai', 'suggest', 'share button', 'feed', 'seo tracking', 'newsletter', 'haSHtag'.toLowerCase()]) expect(all).not.toMatch(new RegExp(`\\b${out}\\b`));
  });

  it('is what the Pricing page shows, one column per group', () => {
    const sec = PUBLISH_PAGES.pricing.designs[0].sections.find((s) => s.id === 'price-gets');
    expect(sec?.content.title).toBe('Every plan includes');
    expect(sec?.layout.columns).toBe(String(EVERY_PLAN_INCLUDES.length));
    expect((sec?.content.items as { title: string; text: string }[]).map((i) => [i.title, i.text])).toEqual(EVERY_PLAN_INCLUDES.map((g) => [g.title, includedText(g.items)]));
  });
});
