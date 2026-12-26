import Link from 'next/link';
import { overlappingCheckoutExample, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS, SHOP_SHARE_SALES } from '@/lib/sales-share';
import { ADD_ONS, ADD_ON_READY, HOSTING_MONTHLY, SETUP_FEE, YEARLY_MONTHS, hostingPrice, type AddOn } from '@/lib/hosting-plans';
import { SALES_SHARE_HOW, SALES_SHARE_STRIPE, SITE_TAKES_NOTHING, addOnGroups, pricingExample, salesBandsText, salesShareExample } from './pricing-lists';
import styles from './PublishParts.module.css';

// The Pricing page's own part: building is quoted, hosting is two plans (decided 2026-12-05 after
// comparing Wix, Squarespace and Shopify), each with a flat one-time setup, plus optional add-ons (2026-12-10).
// Every price says whether it is one time or monthly, right beside it. AI edits are listed as coming soon
// until they are built. All the numbers come from lib/hosting-plans.ts, and the Shop's share of sales from
// lib/sales-share.ts (owner, 2026-12-19: Shop is $19 a month plus a banded share of its sales; Site takes nothing).
const MAILBOX = 'One mailbox on your own domain, once your domain is connected';

const PLANS = [
  {
    name: 'Site',
    price: HOSTING_MONTHLY.site,
    yearly: hostingPrice('site', 'year'),
    setup: SETUP_FEE.site,
    sales: 'Takes nothing from your sales',
    items: ['Your pages and the editor', 'Every template and color scheme', 'Hosting, a secure address and your own domain', MAILBOX, 'A contact form to your inbox'],
    later: '500 AI edits a month, coming soon',
  },
  {
    name: 'Shop',
    price: HOSTING_MONTHLY.shop,
    yearly: hostingPrice('shop', 'year'),
    setup: SETUP_FEE.shop,
    sales: 'Plus a small share of your sales, below',
    items: ['Everything in Site', 'Products, a cart and Stripe checkout', 'Orders, shipping, pickup and order emails', 'Reviews from your buyers'],
    later: '1,500 AI edits a month, coming soon',
    featured: true,
  },
];

const ADD_ON_TEXT: Record<AddOn, string> = {
  google: 'We set up your Google Business Profile and reviews with you, and show you how to keep them up.',
  hashtag: 'Our app for scheduling your own posts to your social accounts.',
  newsletters: 'Send emails to the people who signed up on your site: newsletters you write, a welcome, and thank-yous after an order or a class. From your own address, with no tracking.',
  mail: 'Your mailboxes on a small server of their own, kept apart from everyone else’s.',
  seo: 'Each month, where your site ranks on Google for up to 10 phrases, next to one competitor, and a check for broken links and missing tags. In your monthly report.',
};

/** "$5 a month, plus $35 one-time setup", or "$15, one time": never a bare number. */
export function addOnPrice(a: AddOn): string {
  const { setup, monthly } = ADD_ONS[a];
  return monthly === null ? `$${setup}, one time` : `$${monthly} a month, plus $${setup} one-time setup`;
}

export default function PlanTable() {
  return (
    <section className={styles.plansWrap} aria-labelledby="plans-title">
      {/* This part owns the page's main heading (section type "core"), so the Pricing page's one h1 is here. */}
      <h1 id="plans-title" className="sr-only">Pricing</h1>
      {/* The three charges in one plain sentence (owner, 2026-12-11): every price says one time or monthly beside it. */}
      <p className={styles.chargesLead}>
        Building your site is quoted. Setup is ${SETUP_FEE.site} one time, or ${SETUP_FEE.shop} one time for a shop, and connects your domain, mailbox and payments. Hosting is monthly, and a shop adds a small share of what it sells.
      </p>
      <div className={styles.plans}>
        <div className={styles.build}>
          <h3>Building your site</h3>
          <p>A one-off price, based on how many pages and products you have and how much writing you want from us.</p>
          <p>Separate from the one-time setup fee on each plan.</p>
          <Link href="/start" className="btn btn-outline">Ask for a quote</Link>
        </div>
        {PLANS.map((p) => (
          <div key={p.name} className={styles.plan} data-featured={p.featured ? '' : undefined}>
            <h3>{p.name}</h3>
            <p className={styles.amount}>
              <b>${p.price}</b> <span>a month</span>
            </p>
            <p className={styles.yearly}>or ${p.yearly} a year (save two months)</p>
            <p className={styles.yearly}>{p.sales}</p>
            <p className={styles.setup}>
              Plus <b>${p.setup} one time</b> for setup
            </p>
            <ul>
              {p.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
              <li className={styles.later}>{p.later}</li>
            </ul>
            {/* The start form has no plan question yet, so this links plainly. */}
            <Link href="/start" className={p.featured ? 'btn' : 'btn btn-outline'}>Start with {p.name}</Link>
          </div>
        ))}
      </div>
      {/* The Shop's share of sales: the bands and the worked example come from lib/sales-share.ts, never typed here. */}
      <section className={styles.addons} aria-labelledby="sales-share-title" data-sales-share>
        <h3 id="sales-share-title">A shop’s share of its sales</h3>
        <p className={styles.addonsLead}>
          A Shop pays {salesBandsText()}. {SALES_SHARE_HOW}
        </p>
        <p className={styles.addonsLead}>{salesShareExample().text}</p>
        <p className={styles.addonsLead}>
          {SALES_SHARE_STRIPE} {SITE_TAKES_NOTHING}
        </p>
        <details className={styles.addonsLead}>
          <summary>Which sales count?</summary>
          <p>{SHOP_SHARE_SALES}</p>
          <p>{SHOP_SHARE_REFUNDS}</p>
        </details>
        <details className={styles.addonsLead}>
          <summary>Why can the share differ for the same monthly sales?</summary>
          <p>{SHOP_SHARE_HOLDS}</p>
          <p>{overlappingCheckoutExample()}</p>
        </details>
      </section>
      <div className={styles.addons}>
        <h3>Add-ons</h3>
        <p className={styles.addonsLead}>
          Optional, on either plan. Take only what you need, and stop a monthly one at any time. A monthly one is billed with your plan, on the same bill: on a yearly plan, yearly at {YEARLY_MONTHS} months’ price.
        </p>
        {/* By goal, ready ones first, so the list doesn't open with something a visitor can't buy (owner, 2026-12-12). */}
        {addOnGroups().map((g, i) => (
          <div key={g.title} className={styles.addonGroup}>
            <h4 id={`addons-${i}`}>{g.title}</h4>
            <ul aria-labelledby={`addons-${i}`}>
              {g.addOns.map((a) => (
                <li key={a}>
                  <span className={styles.addonName}>{ADD_ONS[a].name}</span>
                  <span className={styles.addonText}>{ADD_ON_TEXT[a]}</span>
                  <span className={styles.addonPrice}>
                    {ADD_ON_READY[a] ? null : <b className={styles.soon}>Coming soon. </b>}
                    {addOnPrice(a)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className={styles.addonsLead}>{pricingExample().text}</p>
      </div>
      <p className={styles.fine}>Card fees go to Stripe directly, at Stripe&apos;s standard rates. The Site plan takes nothing from your sales.</p>
    </section>
  );
}
