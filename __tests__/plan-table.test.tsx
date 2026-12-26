// publiSH's Pricing page part (components/showcase/PlanTable.tsx): every price comes from lib/hosting-plans.ts,
// and every price says right beside it whether it is one time or monthly (the owner asked "are these 1 time fees?").
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PlanTable, { addOnPrice } from '@/components/showcase/PlanTable';
import { ADD_ONS, ADD_ON_READY, HOSTING_MONTHLY, SETUP_FEE, hostingPrice } from '@/lib/hosting-plans';

const text = (html = renderToStaticMarkup(<PlanTable />)) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&apos;/g, '’')
    .replace(/\s+/g, ' ');

describe('the Pricing page plans', () => {
  it('shows the hosting, setup and add-on prices from lib/hosting-plans.ts', () => {
    const t = text();
    for (const plan of ['site', 'shop'] as const) {
      expect(t).toContain(`$${HOSTING_MONTHLY[plan]} a month`);
      expect(t).toContain(`or $${hostingPrice(plan, 'year')} a year`);
    }
    expect(t).toContain(`Plus $${SETUP_FEE.site} one time for setup`);
    expect(t).toContain(`Plus $${SETUP_FEE.shop} one time for setup`);
    for (const a of Object.values(ADD_ONS)) expect(t).toContain(a.name);
    expect(t).toContain(`$${ADD_ONS.google.setup}, one time`);
    expect(t).toContain(`$${ADD_ONS.hashtag.monthly} a month, plus $${ADD_ONS.hashtag.setup} one-time setup`);
    expect(t).toContain(`$${ADD_ONS.mail.monthly} a month, plus $${ADD_ONS.mail.setup} one-time setup`);
    expect(t).toContain(`$${ADD_ONS.newsletters.monthly} a month, plus $${ADD_ONS.newsletters.setup} one-time setup`);
    // The owner's pick: the building quote says it is a separate charge from the setup fee.
    expect(t).toContain('Separate from the one-time setup fee on each plan.');
  });

  it('never shows a bare price: each one says one time, a month or a year', () => {
    // The sales-share block is a worked example in dollars of SALES, not a price list: __tests__/sales-share-pricing.test.tsx covers it.
    const t = text(renderToStaticMarkup(<PlanTable />).replace(/<section[^>]*data-sales-share[\s\S]*?<\/section>/, ''));
    const prices = [...t.matchAll(/\$\d[\d,]*/g)];
    expect(prices.length).toBeGreaterThanOrEqual(9);
    for (const m of prices) expect(t.slice(m.index, m.index + 40), m[0]).toMatch(/^\$\d[\d,]*,? (a month|a year|one time|one-time)/);
    for (const a of ['google', 'hashtag', 'newsletters', 'mail'] as const) expect(addOnPrice(a)).toMatch(/one.time/);
  });

  it('the board’s minutes log uses the same prices as the Pricing page (one source)', async () => {
    const { partOf, ADDON_MONTHLY } = await import('@/lib/marketing');
    expect(partOf('site').cents).toBe(SETUP_FEE.site * 100);
    expect(partOf('shop').cents).toBe(SETUP_FEE.shop * 100);
    for (const a of ['google', 'hashtag', 'mail'] as const) expect(partOf(a).cents).toBe(ADD_ONS[a].setup * 100);
    expect(ADDON_MONTHLY).toEqual({ hashtag: ADD_ONS.hashtag.monthly * 100, newsletters: ADD_ONS.newsletters.monthly * 100, mail: ADD_ONS.mail.monthly * 100, seo: ADD_ONS.seo.monthly * 100 });
  });

  it('lists the included mailbox once (Shop says "Everything in Site"), and says it needs the domain connected', () => {
    const html = renderToStaticMarkup(<PlanTable />);
    // Owner, 2026-12-11: Shop doesn't repeat the mailbox after "Everything in Site".
    expect(html.match(/One mailbox on your own domain, once your domain is connected/g)).toHaveLength(1);
  });

  it('says the three charges in one plain sentence near the top, prices from lib/hosting-plans.ts', () => {
    const t = text();
    expect(t).toContain(`Building your site is quoted. Setup is $${SETUP_FEE.site} one time, or $${SETUP_FEE.shop} one time for a shop, and connects your domain, mailbox and payments. Hosting is monthly, and a shop adds a small share of what it sells.`);
    expect(t.indexOf('Building your site is quoted')).toBeLessThan(t.indexOf('Plus $'));
  });

  it('shows the own mail server as Coming soon, with its price, until a client’s mailboxes can move (owner, 2026-12-11)', () => {
    expect(ADD_ON_READY).toEqual({ google: true, hashtag: false, newsletters: true, mail: false, seo: true });
    const t = text();
    expect(t).toContain(`Coming soon. $${ADD_ONS.mail.monthly} a month, plus $${ADD_ONS.mail.setup} one-time setup`);
    // Email newsletters is for sale (owner, 2026-12-13): its price, with no Coming soon before it.
    const price = `$${ADD_ONS.newsletters.monthly} a month, plus $${ADD_ONS.newsletters.setup} one-time setup`;
    expect(t).toContain(price);
    expect(t).not.toContain(`Coming soon. ${price}`);
    // haSHtag too (owner, 2026-12-11), until a channel is proven end to end.
    expect(t).toContain(`Coming soon. $${ADD_ONS.hashtag.monthly} a month, plus $${ADD_ONS.hashtag.setup} one-time setup`);
    // SEO tracking is for sale (owner, 2026-12-13): its price, with no Coming soon before it.
    const seoPrice = `$${ADD_ONS.seo.monthly} a month, plus $${ADD_ONS.seo.setup} one-time setup`;
    expect(t).toContain(seoPrice);
    expect(t).not.toContain(`Coming soon. ${seoPrice}`);
    expect(t.match(/Coming soon/g)).toHaveLength(2);
  });
});
