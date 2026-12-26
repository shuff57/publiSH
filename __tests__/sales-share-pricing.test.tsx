// The Shop plan's price (owner, 2026-12-19): $19 a month plus a banded share of the shop's own sales, the Makers market's
// schedule; the Site plan stays $19 and takes nothing. The bands live in lib/sales-share.ts, and every number in copy is
// computed from them here, never typed. Source-level and renderToStaticMarkup only (jsdom cannot start in this repo).
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PlanTable from '@/components/showcase/PlanTable';
import { PUBLISH_PAGES } from '@/components/showcase/publish-pages';
import { SALES_SHARE_HOW, SITE_TAKES_NOTHING, pricingExample, salesBandsText, salesShareExample, salesShareShort } from '@/components/showcase/pricing-lists';
import { HOSTING_MONTHLY, SETUP_FEE, hostingPrice, planMonthlyLabel } from '@/lib/hosting-plans';
import { createSubscriptionLink, type StripeOpts } from '@/lib/billing-stripe';
import { monthlyMarketFee, marketSaleFee } from '@/lib/market-shop';
import { SALES_BANDS, bandPercent, dollarsText, overlappingCheckoutExample, salesFeeCents, SHOP_SHARE_HOLDS } from '@/lib/sales-share';

const read = (p: string) => readFileSync(p, 'utf8');
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, '’').replace(/\s+/g, ' ');

describe('the bands', () => {
  it('are 4% of the first $1,000, 2.5% of the next $4,000 and 1.5% above $5,000', () => {
    expect(SALES_BANDS).toEqual([
      { upToCents: 100_000, basisPoints: 400 },
      { upToCents: 500_000, basisPoints: 250 },
      { upToCents: Infinity, basisPoints: 150 },
    ]);
    expect(SALES_BANDS.map((b) => bandPercent(b.basisPoints))).toEqual(['4%', '2.5%', '1.5%']);
  });

  it('give the same fee as the Makers market’s monthlyMarketFee for $0, $999.99, $1,000, $1,500, $5,000 and $10,000', () => {
    // Worked by hand: $999.99 x 4% = $39.9996 (rounds to $40.00); $1,500 = $40 + 2.5% x $500 = $52.50;
    // $5,000 = $40 + 2.5% x $4,000 = $140; $10,000 = $140 + 1.5% x $5,000 = $215.
    const cases: [number, number][] = [
      [0, 0],
      [99_999, 4_000],
      [100_000, 4_000],
      [150_000, 5_250],
      [500_000, 14_000],
      [1_000_000, 21_500],
    ];
    for (const [sales, fee] of cases) {
      expect(salesFeeCents(sales), `${sales}`).toBe(fee);
      expect(monthlyMarketFee(sales), `${sales}`).toBe(fee);
    }
  });

  it('keep a stream of small sales equal to one sale of the same value (the Makers market behaviour)', () => {
    expect(marketSaleFee(0, 100_000) + marketSaleFee(100_000, 50_000)).toBe(monthlyMarketFee(150_000));
    expect(marketSaleFee(450_000, 100_000)).toBe(monthlyMarketFee(550_000) - monthlyMarketFee(450_000));
  });

  it('say their numbers the way the copy does', () => {
    expect(salesBandsText()).toBe('4% of the first $1,000 of a month’s sales, 2.5% of the next $4,000, and 1.5% of anything above $5,000');
    expect(salesShareShort()).toBe('4% of the first $1,000 a month, less above that');
    expect(['$0', '$40', '$52.50', '$1,000'].map((s) => s)).toEqual([dollarsText(0), dollarsText(4000), dollarsText(5250), dollarsText(100_000)]);
  });
});

describe('the worked examples', () => {
  it('$1,500 in a month: $19 for the plan plus $52.50 ($40 + $12.50) = $71.50, computed from the bands', () => {
    const e = salesShareExample(150_000);
    expect(e.feeCents).toBe(monthlyMarketFee(150_000));
    expect(e.feeCents).toBe(5_250);
    expect(e.parts.map((p) => p.feeCents)).toEqual([4_000, 1_250]);
    expect(e.parts.reduce((t, p) => t + p.feeCents, 0)).toBe(e.feeCents);
    expect(e.planDollars).toBe(HOSTING_MONTHLY.shop);
    expect(e.totalCents).toBe(HOSTING_MONTHLY.shop * 100 + 5_250);
    expect(e.text).toBe(
      'Suppose a shop has $1,500 in eligible sales in a month with no refunds or overlapping checkouts. It pays $19 for the plan plus $52.50 of sales share (4% of the first $1,000 is $40, and 2.5% of the next $500 is $12.50). That comes to $71.50 in total before Stripe’s card fees.'
    );
  });

  it('every example, whatever the sales, adds up: parts sum to the fee and the total is plan + fee', () => {
    for (const dollars of [0, 100, 999, 1_000, 1_500, 4_000, 5_000, 6_000, 10_000, 25_000]) {
      const e = salesShareExample(dollars * 100);
      expect(e.text).not.toContain('()');
      expect(e.feeCents, `${dollars}`).toBe(monthlyMarketFee(dollars * 100));
      expect(e.parts.reduce((t, p) => t + p.feeCents, 0), `${dollars}`).toBe(e.feeCents);
      expect(e.totalCents).toBe(HOSTING_MONTHLY.shop * 100 + e.feeCents);
      expect(e.text).toContain(`${dollarsText(e.feeCents)} of sales share`);
      expect(e.text).toContain(`${dollarsText(e.totalCents)} in total`);
    }
    // $6,000 reaches the third band: $40 + $100 + 1.5% x $1,000 = $15 -> $155, so $174 with the plan.
    expect(salesShareExample(600_000).parts.map((p) => p.text)).toEqual(['4% of the first $1,000 is $40', '2.5% of the next $4,000 is $100', '1.5% of the $1,000 above $5,000 is $15']);
    expect(salesShareExample(600_000).totalCents).toBe(17_400);
  });
});

describe('the Pricing page', () => {
  const html = renderToStaticMarkup(<PlanTable />);
  const t = plain(html);

  it('shows Shop at $19 a month, Site at $19, and the Shop’s share of sales with the bands and the example', () => {
    expect(HOSTING_MONTHLY).toEqual({ site: 19, shop: 19 });
    expect(t).toContain(`Shop $${HOSTING_MONTHLY.shop} a month or $${hostingPrice('shop', 'year')} a year`);
    expect(t).toContain(`A Shop pays ${salesBandsText()}.`);
    expect(t).toContain(salesShareExample().text);
    expect(t).toContain(SALES_SHARE_HOW);
    expect(t).toContain('each month in your shop’s time zone');
    expect(t).toContain('Which sales count?');
    expect(t).toContain('Sales tax and shipping are excluded');
    expect(t).toContain('Gift cards count when sold or topped up');
    expect(t).toContain('Quotes, classes and class passes carry no share');
    expect(t).toContain('We return the share on the refunded goods');
    expect(t).toContain('the original card payment’s split between goods, tax and shipping');
    expect(t).not.toContain('in proportion');
    expect(t).toContain('We set the share when checkout starts and collect it when the buyer pays');
  });

  it('qualifies the $500 example and shows the fee if an earlier $1,000 checkout held the first band', () => {
    expect(t).toContain('$500 in eligible sales in a month with no refunds or overlapping checkouts');
    expect(t).toContain('Why can the share differ for the same monthly sales?');
    expect(t).toContain(SHOP_SHARE_HOLDS);
    expect(t).toContain(overlappingCheckoutExample());
    const prior = SALES_BANDS[0].upToCents;
    const share = salesFeeCents(prior + 50_000) - salesFeeCents(prior);
    expect(share).toBe(1_250);
    expect(t).toContain(`Its share stays ${dollarsText(share)} even if the earlier checkout expires`);
    expect(t).toContain('refunded in full');
    expect(salesShareExample().feeCents).toBe(2_000);
  });

  it('says card fees go to Stripe separately, and that the Site plan takes nothing from sales', () => {
    expect(t).toContain('Card fees go to Stripe directly, at Stripe’s standard rates, on top of this.');
    expect(t).toContain(SITE_TAKES_NOTHING);
    expect(t).toContain('Takes nothing from your sales'); // the Site card
    expect(t).toContain('The Site plan takes nothing from your sales.');
  });

  it('no longer says the Shop plan is $39 or that publiSH takes nothing from a Shop’s sales', () => {
    // The $500 worked example legitimately totals $39 (4% of $500 is $20, plus $19), so only a $39 PRICE is forbidden.
    expect(t).not.toMatch(/\$39 a month|Shop \$39|\$39\/mo/i);
    expect(t).toContain('$39 in total');
    expect(t).not.toMatch(/publiSH takes nothing/i);
    expect(t).not.toMatch(/no cut of your sales/i);
  });

  it('keeps the Shop’s share out of the monthly price: the plan card says $19 a month and the share below', () => {
    expect(t).toContain('Plus a small share of your sales, below');
    expect(t).toMatch(/Shop \$19 a month/);
  });

  it('the example total beside the add-ons names the share instead of hiding it', () => {
    expect(pricingExample().text).toContain('a month, plus a share of its sales, plus $');
    expect(pricingExample(undefined, 'site').text).not.toContain('share of its sales');
    expect(t).toContain(`$${SETUP_FEE.shop}`);
  });
});

describe('every public page says the same thing', () => {
  const everything = JSON.stringify(PUBLISH_PAGES);
  const forbidden = [/\$39\b/, /publiSH takes nothing/i, /Nothing taken from your sales/i, /no cut of your sales/i, /one flat (monthly )?price/i, /flat monthly price/i];

  it('has no page, design, description or FAQ that says $39, "takes nothing" for a shop, or a flat price', () => {
    for (const f of forbidden) expect(everything, String(f)).not.toMatch(f);
  });

  it('home’s “Can I sell online?” and pricing’s card-fee answers name the share from the bands, and the Site plan taking nothing', () => {
    const faq = JSON.stringify(PUBLISH_PAGES.home.designs[0].sections.find((s) => s.type === 'faq')!.content);
    expect(faq).toContain(`a small share of each eligible sale (${salesShareShort()})`);
    expect(faq).toContain('the Site plan takes nothing from sales');
    const bakery = JSON.stringify(PUBLISH_PAGES.pricing.designs.find((d) => d.id === 'bakery')!.sections);
    expect(bakery).toContain(`On the Shop plan we also take a small share of each eligible sale (${salesShareShort()}). The Site plan takes nothing from sales.`);
    const barber = JSON.stringify(PUBLISH_PAGES.pricing.designs.find((d) => d.id === 'barber')!.sections);
    expect(barber).toContain(`A shop adds a small share of each eligible sale (${salesShareShort()}). ${SITE_TAKES_NOTHING}`);
    expect(PUBLISH_PAGES.pricing.description).toBe(`A quote to build your website, then hosting from $${HOSTING_MONTHLY.site} a month for the editor and support, with a small share of sales on the Shop plan.`);
  });

  it('every pricing design says, somewhere on the page, that the Site plan takes nothing from sales', () => {
    // The plans (PlanTable) are on every design, and say it themselves.
    expect(plain(renderToStaticMarkup(<PlanTable />))).toContain('The Site plan takes nothing');
    for (const d of PUBLISH_PAGES.pricing.designs) expect(d.sections.some((s) => s.type === 'core'), d.id).toBe(true);
  });
});

describe('the home page price strip', () => {
  it('is one line under the top section of every design, linking to /pricing, built from the prices', () => {
    for (const d of PUBLISH_PAGES.home.designs) {
      const [hero, strip] = d.sections;
      expect(hero.type, d.id).toBe('hero');
      expect(strip.id, d.id).toBe('home-price');
      expect(strip.type, d.id).toBe('text');
      const c = strip.content as { title: string; body: string; link: { label: string; href: string } };
      expect(c.body, d.id).toBe(`From $${HOSTING_MONTHLY.site} a month. A shop adds a small share of sales; building your site is quoted.`);
      expect(c.title, d.id).toBe('');
      expect(c.link, d.id).toEqual({ label: 'See pricing', href: '/pricing' });
    }
  });

  it('renders on the home page with its link, and says nothing untrue about the Site plan or the quote', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    const html = renderToStaticMarkup(<PublishPage pageKey="home" makers={false} />);
    expect(plain(html)).toContain('From $19 a month. A shop adds a small share of sales; building your site is quoted.');
    expect(html).toMatch(/<a[^>]*href="\/pricing"[^>]*><span[^>]*>See pricing<\/span>/);
  }, 30_000);
});

describe('the owner board and the terms read the same numbers', () => {
  it('the board labels a Shop with its share and does not read the Shop price on its own', () => {
    expect(planMonthlyLabel('site')).toBe('$19 a month');
    expect(planMonthlyLabel('shop')).toBe('$19 a month plus a share of sales');
    const board = read('components/owner/OwnerAdmin.tsx');
    expect(board).toContain("planMonthlyLabel('shop')");
    expect(board).not.toContain('HOSTING_MONTHLY');
  });

  it('the hosting terms read hosting prices and sales bands from the same sources as the pricing page', () => {
    const src = read('lib/hosting-terms.ts');
    expect(src).toContain('HOSTING_MONTHLY.shop');
    expect(src).toContain('salesBandsText()');
    expect(src).not.toMatch(/\$39\b/);
  });

  it('the Makers market schedule is the same function, so its page and the plan can never drift', () => {
    expect(read('lib/market-shop.ts')).toContain("from './sales-share'");
    expect(monthlyMarketFee).toBe(salesFeeCents);
  });
});

describe('what the Makers pages say publiSH takes', () => {
  it('the Makers pages say the DIRECTORY takes nothing, never that publiSH takes nothing from sales (owner, 2026-12-20)', () => {
    for (const f of ['app/makers/join/page.tsx', 'app/makers/about/page.tsx', 'components/showcase/Makers.tsx']) {
      const src = read(f);
      expect(src, f).toMatch(/the directory (takes|doesn['’]t take)/i);
      expect(src, f).not.toMatch(/we take (nothing from your sales|no commission|no cut)|We don['’]t take a cut|and there['’]s no cut/);
    }
  });
});

describe('billing is not changed by the new price', () => {
  it('a NEW Shop subscription link charges the monthly price only: no percentage, no application fee on the subscription', async () => {
    const forms: Record<string, string>[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      forms.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
      return new Response(JSON.stringify({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }), { status: 200 });
    }) as typeof fetch;
    const o: StripeOpts = { key: 'sk_test_' + 'a'.repeat(24), fetchImpl, now: new Date('2027-01-05T12:00:00Z') };
    for (const interval of ['month', 'year'] as const) {
      await createSubscriptionLink(o, { customerId: 'cus_1', siteKey: 'testcandles', siteName: 'Test Candle Co', plan: 'shop', interval, returnUrl: 'https://publish.lefthanddev.com/pricing' });
      const form = forms.at(-1)!;
      expect(form['line_items[0][price_data][unit_amount]']).toBe(String(hostingPrice('shop', interval) * 100));
      expect(Object.keys(form).filter((k) => /application_fee|percent/i.test(k))).toEqual([]);
    }
    expect(forms.map((f) => f['line_items[0][price_data][unit_amount]'])).toEqual(['1900', '19000']);
  });

  it('"Apply new prices" never reads the hosting price: it moves add-on items only (an existing Shop subscriber keeps what Stripe has)', () => {
    const src = read('lib/billing-addons.ts');
    const apply = src.slice(src.indexOf('export async function applyNewPrices'), src.indexOf('export async function applyNewPrices') + 1500);
    expect(apply).not.toMatch(/hostingPrice|HOSTING_MONTHLY/);
    // The only reader of hostingPrice in the sync code is the board's pure display line.
    expect(src.match(/hostingPrice\(/g)).toHaveLength(1);
  });
});
