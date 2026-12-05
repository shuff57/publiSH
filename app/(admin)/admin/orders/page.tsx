import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { formatPrice } from '@/lib/utils';
import { ageInDays, delayNoticeDue, listOrders, DELAY_FLAG_DAYS } from '@/lib/admin-orders';
import { ORDER_STATUSES } from '@/lib/types';
import ui from '../admin-ui.module.css';
import styles from './orders.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders' };

const FILTERS = ['open', 'all', ...ORDER_STATUSES];
const label = (s: string) => s.replace(/_/g, ' ');
const age = (days: number) => (days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`);

export default async function AdminOrdersPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter = 'open' } = await searchParams;
  const results = await listOrders(getD1(), filter);

  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Orders</h1>
          <p className={ui.sub}>
            Oldest first. Tap an order to update it. Paid orders not shipped {DELAY_FLAG_DAYS} days after payment are
            flagged for a delay notice: the shipping page promises an email before day 30. You also get this
            list by email each morning (Settings &rarr; Your email).
          </p>
        </div>
      </div>

      <nav className={styles.filters} aria-label="Filter orders">
        {FILTERS.map((f) => (
          <Link key={f} href={`/admin/orders?filter=${f}`} className={ui.preset} aria-current={f === filter ? 'page' : undefined}>
            {label(f)}
          </Link>
        ))}
      </nav>

      {results.length === 0 ? (
        <div className={ui.empty}>
          <p>No orders in this view.</p>
        </div>
      ) : (
        <ul className={ui.rows}>
          {results.map((o) => {
            const late = delayNoticeDue(o.status, o.paid_at ?? o.created_at);
            const placed = new Date(o.created_at.replace(' ', 'T') + 'Z');
            return (
              <li key={o.id} className={ui.row}>
                <Link href={`/admin/orders/${o.id}`} className={`${ui.rowLink} ${styles.order}`}>
                  <span className={styles.num}>#{o.id}</span>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>{o.customer_name ?? 'No customer'}</span>
                    <span className={styles.badges}>
                      <span className={`${ui.badge} ${o.status === 'pending' || o.status === 'processing' ? ui.badgeCurrent : ''}`}>{label(o.status)}</span>
                      {o.fulfillment === 'pickup' && <span className={ui.badge}>Pickup</span>}
                      {late && <span className={`${ui.badge} ${ui.badgeHidden}`}>Delay notice due</span>}
                    </span>
                    <span className={`${ui.rowMeta} ${styles.meta}`}>
                      <time dateTime={placed.toISOString()} title={placed.toLocaleDateString('en-US', { timeZone: 'UTC' })}>
                        {age(ageInDays(o.created_at))}
                      </time>
                      {o.customer_email && <> &middot; {o.customer_email}</>}
                      {o.tracking_number && <> &middot; {o.tracking_carrier ?? ''} {o.tracking_number}</>}
                    </span>
                  </span>
                  <span className={styles.money}>
                    {formatPrice(o.total_amount)}
                    {o.refunded_amount ? <small>&minus;{formatPrice(o.refunded_amount)} refunded</small> : null}
                  </span>
                </Link>
                <CaretRight size={16} aria-hidden="true" className={styles.caret} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
