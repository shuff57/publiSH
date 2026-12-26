import Link from 'next/link';
import type { ReactNode } from 'react';
import Stars from '@/components/Stars';
import type { Moderation, ModerationItem } from '@/lib/reviews';
import { DismissButton, HideButton } from './ModerationButtons';
import ui from '../admin-ui.module.css';
import styles from '@/components/admin-ui/ReviewRow.module.css';

/** Admin → Reviews on a drop shop: the reviews written on product pages, their replies and what was reported. */
export default function ProductReviewModeration({ reports, shown, hidden }: Moderation) {
  return (
    <section id="product-reviews" aria-labelledby="product-reviews-title" style={{ display: 'grid', gap: 12, marginTop: 24 }}>
      <h2 id="product-reviews-title" className={ui.sectionTitle}>Product reviews</h2>
      <p className={ui.sub} style={{ margin: 0 }}>
        Written by signed-in customers on a product&rsquo;s page. Hide one only if it breaks a review rule, never because
        the rating is low: a hidden review&rsquo;s words and stars stop showing. To reply, open the product&rsquo;s page
        while signed in here.
      </p>

      <h3>Open reports ({reports.length})</h3>
      {reports.length === 0 ? (
        <p className={ui.sub}>No open reports.</p>
      ) : (
        <Items>
          {reports.map((r) => (
            <Item key={r.id} item={r}>
              <p className={ui.help}>
                Reason: {r.reason || 'None given'} (reported by {r.reporter ?? 'a deleted account'}, {r.reportedAt.slice(0, 10)})
              </p>
              <div className={styles.actions}>
                <HideButton reviewId={r.reviewId} replyId={r.replyId} hidden={r.hidden} />
                <DismissButton reviewId={r.reviewId} replyId={r.replyId} />
              </div>
            </Item>
          ))}
        </Items>
      )}

      <h3>Showing ({shown.length})</h3>
      {shown.length === 0 ? (
        <p className={ui.sub}>No product reviews yet.</p>
      ) : (
        <Items>
          {shown.map((i) => (
            <Item key={`${i.reviewId}-${i.replyId ?? 0}`} item={i}>
              <div className={styles.actions}>
                <HideButton reviewId={i.reviewId} replyId={i.replyId} hidden={false} />
              </div>
            </Item>
          ))}
        </Items>
      )}

      {hidden.length > 0 && (
        <>
          <h3>Hidden ({hidden.length})</h3>
          <Items>
            {hidden.map((i) => (
              <Item key={`${i.reviewId}-${i.replyId ?? 0}`} item={i}>
                <div className={styles.actions}>
                  <HideButton reviewId={i.reviewId} replyId={i.replyId} hidden />
                </div>
              </Item>
            ))}
          </Items>
        </>
      )}
    </section>
  );
}

function Items({ children }: { children: ReactNode }) {
  return <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>{children}</ul>;
}

function Item({ item, children }: { item: ModerationItem; children: ReactNode }) {
  return (
    <li className={styles.row} data-hidden={item.hidden}>
      <div className={styles.meta}>
        {item.rating !== null && <Stars value={item.rating} size={14} />}
        <strong>{item.author}</strong>
        <span>{item.replyId ? 'reply on' : 'review of'}</span>
        <Link href={`/piece/${item.productSlug}`}>{item.productName}</Link>
        <span>{item.createdAt.slice(0, 10)}</span>
        {item.hidden && <span className={`${ui.badge} ${ui.badgeHidden}`}>Hidden</span>}
      </div>
      <p className={styles.comment}>{item.body}</p>
      {children}
    </li>
  );
}
