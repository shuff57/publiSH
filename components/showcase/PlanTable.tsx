import Link from 'next/link';
import { HOSTING_MONTHLY, hostingPrice } from '@/lib/hosting-plans';
import styles from './PublishParts.module.css';

// The Pricing page's own part: building is quoted, hosting is two plans (decided 2026-12-05 after
// comparing Wix, Squarespace and Shopify). AI edits are listed as coming soon until they are built.
const PLANS = [
  {
    name: 'Site',
    price: HOSTING_MONTHLY.site,
    yearly: hostingPrice('site', 'year'),
    items: ['Your pages and the editor', 'Every template and colour scheme', 'Hosting, a secure address and your own domain', 'A contact form to your inbox'],
    later: '500 AI edits a month, coming soon',
  },
  {
    name: 'Shop',
    price: HOSTING_MONTHLY.shop,
    yearly: hostingPrice('shop', 'year'),
    items: ['Everything in Site', 'Products, a cart and Stripe checkout', 'Orders, shipping, pickup and order emails', 'Reviews from your buyers'],
    later: '1,500 AI edits a month, coming soon',
    featured: true,
  },
];

export default function PlanTable() {
  return (
    <section className={styles.plansWrap} aria-labelledby="plans-title">
      <h2 id="plans-title" className="sr-only">Plans</h2>
      <div className={styles.plans}>
        <div className={styles.build}>
          <h3>Building your site</h3>
          <p>A one-off price, based on how many pages and products you have and how much writing you want from us.</p>
          <Link href="/start" className="btn btn-outline">Ask for a quote</Link>
        </div>
        {PLANS.map((p) => (
          <div key={p.name} className={styles.plan} data-featured={p.featured ? '' : undefined}>
            <h3>{p.name}</h3>
            <p className={styles.amount}>
              <b>${p.price}</b> <span>a month</span>
            </p>
            <p className={styles.yearly}>or ${p.yearly} a year (save two months)</p>
            <ul>
              {p.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
              <li className={styles.later}>{p.later}</li>
            </ul>
          </div>
        ))}
      </div>
      <p className={styles.fine}>Card fees go to Stripe directly, at Stripe&apos;s standard rates. publiSH takes nothing from your sales.</p>
    </section>
  );
}
