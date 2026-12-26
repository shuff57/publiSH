import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { productGroup } from '@/lib/shop-words';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import ui from '../admin-ui.module.css';
import styles from './restock.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Waiting for restock' };

interface Row {
  id: number;
  email: string;
  confirmed_at: string;
  product_id: number;
  name: string;
  stock_kind: string;
  stock_qty: number | null;
  archived_at: string | null;
}

// Who confirmed "Email me when it's back" (lib/stock-notifications.ts) and hasn't been emailed yet, by piece. Drop
// stores only. The admin layout is the sign-in guard, as on the other admin pages.
export default async function RestockPage() {
  if (!isDropStore(site())) notFound();
  const { results } = await getD1()
    .prepare(
      `SELECT s.id, s.email, s.confirmed_at, p.id AS product_id, p.name, p.stock_kind, p.stock_qty, p.archived_at
       FROM stock_notifications s JOIN products p ON p.id = s.product_id
       WHERE s.confirmed_at IS NOT NULL AND s.notified_at IS NULL
       ORDER BY p.name, p.id, s.confirmed_at, s.id`
    )
    .all<Row>();
  const pieces = new Map<number, Row[]>();
  for (const r of results) pieces.set(r.product_id, [...(pieces.get(r.product_id) ?? []), r]);
  const group = productGroup(site()).noun;

  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Waiting for restock</h1>
          <p className={ui.sub}>
            People who asked to be told when a sold-out piece is back. Each gets one email once the piece is in stock,
            showing on your current {group} and your shop is live.
          </p>
        </div>
      </div>

      {pieces.size === 0 && <div className={ui.empty}>Nobody is waiting.</div>}

      {[...pieces.entries()].map(([productId, rows]) => {
        const { name, stock_kind, stock_qty, archived_at } = rows[0];
        const soldOut = stock_kind !== 'made-to-order' && Number(stock_qty ?? 0) <= 0;
        return (
          <section key={productId} className={styles.piece}>
            <h2 className={styles.name}>
              {archived_at ? name : <Link href={`/admin/pieces/${productId}`}>{name}</Link>}
            </h2>
            <p className={styles.meta}>
              {rows.length} waiting · {archived_at ? 'Removed from the shop' : soldOut ? 'Sold out' : 'In stock, email not sent yet'}
            </p>
            <ul className={styles.people}>
              {rows.map((r) => (
                <li key={r.id}>
                  <span className={styles.email}>{r.email}</span>
                  <span className={styles.date}>asked {r.confirmed_at.slice(0, 10)}</span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
