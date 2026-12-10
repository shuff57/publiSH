import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { listCodes } from '@/lib/discounts';
import { describeDiscount } from '@/lib/checkout/discount';
import { hasOrderPolicies } from '@/lib/legal';
import { siteTimeZone } from '@/lib/site';
import { fromSql, toSql } from '@/lib/zoned-time';
import { formatPrice } from '@/lib/utils';
import { DiscountForm, DiscountList, type DiscountView } from '@/components/admin-ui/Discounts';
import ui from '../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Discounts' };

/** A stored UTC instant as a day on the site's clock: "Mar 1, 2027". */
function day(sql: string, tz: string, endExclusive = false): string {
  const d = fromSql(sql);
  // An end is stored as the start of the next day: show the last day it works.
  if (endExclusive) d.setTime(d.getTime() - 1000);
  return d.toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric', year: 'numeric' });
}

// Admin → Discounts (lib/discounts.ts): codes buyers type at checkout, or open from a share link.
export default async function AdminDiscountsPage() {
  if (!hasOrderPolicies()) notFound();
  const tz = siteTimeZone();
  const now = toSql(new Date());
  const codes: DiscountView[] = (await listCodes(getD1())).map((c) => {
    const limits = [
      c.startsAt && `from ${day(c.startsAt, tz)}`,
      c.endsAt && `until ${day(c.endsAt, tz, true)}`,
      c.minOrderCents && `orders of ${formatPrice(c.minOrderCents / 100)}+`,
      c.oncePerCustomer && 'once per customer',
    ].filter((x): x is string => !!x);
    const over = c.endsAt && now >= c.endsAt ? 'Ended' : c.maxUses !== null && c.uses >= c.maxUses ? 'Used up' : c.startsAt && now < c.startsAt ? 'Not started' : null;
    return { id: c.id, code: c.code, what: describeDiscount(c.kind, c.value), limits, uses: c.uses, maxUses: c.maxUses, active: c.active, over, note: c.note };
  });
  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Discounts</h1>
          <p className={ui.sub}>Codes buyers type at checkout. Each has a share link that fills the code in by itself.</p>
        </div>
      </div>
      <DiscountList codes={codes} />
      <section className={ui.section} aria-labelledby="new-code">
        <h2 id="new-code" className={ui.sectionTitle}>New code</h2>
        <DiscountForm />
      </section>
    </div>
  );
}
