import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import Stars from '@/components/Stars';
import { getD1 } from '@/lib/db';
import { formatPrice } from '@/lib/utils';
import { emailFromKey, getPerson, initials, type TimelineItem } from '@/lib/contacts';
import ContactPanel from './ContactPanel';
import { getGoogleReviewLink } from '@/lib/review-links';
import ui from '../../admin-ui.module.css';
import styles from '../contacts.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Contact' };

const day = (at: string) => {
  const d = new Date(at.includes('T') ? at : at.replace(' ', 'T') + 'Z');
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : at.slice(0, 10);
};
const label = (s: string) => s.replace(/_/g, ' ');

function Item({ item }: { item: TimelineItem }) {
  switch (item.kind) {
    case 'order':
      return (
        <li className={styles.item}>
          <div className={styles.itemHead}>
            <strong>Order <Link href={`/admin/orders/${item.id}`}>#{item.id}</Link></strong>
            <span>{formatPrice(item.total)}</span>
            <span className={ui.badge}>{label(item.status)}</span>
            <time>{day(item.at)}</time>
          </div>
        </li>
      );
    case 'message':
      return (
        <li className={styles.item} data-unread={item.unread}>
          <div className={styles.itemHead}>
            <strong>Message</strong>
            {item.unread && <span className={`${ui.badge} ${styles.unread}`}>New</span>}
            <time>{day(item.at)}</time>
          </div>
          {item.answers.length > 0 && (
            <dl className={styles.answers}>
              {item.answers.map((a) => (
                <div key={a.label} style={{ display: 'contents' }}>
                  <dt>{a.label}</dt>
                  <dd>{a.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className={styles.itemBody}>{item.message}</p>
        </li>
      );
    case 'review':
      return (
        <li className={styles.item}>
          <div className={styles.itemHead}>
            <strong>Review</strong>
            <Stars value={item.rating} size={13} />
            <span>for <Link href={`/admin/orders/${item.orderId}`}>order #{item.orderId}</Link></span>
            {item.hidden && <span className={`${ui.badge} ${ui.badgeHidden}`}>Words hidden</span>}
            <time>{day(item.at)}</time>
          </div>
          {item.comment && <p className={styles.itemBody}>{item.comment}</p>}
        </li>
      );
    case 'restock':
      return (
        <li className={styles.item}>
          <div className={styles.itemHead}>
            <strong>Restock sign-up</strong>
            <span>{item.product}</span>
            {item.notified && <span className={ui.badge}>Told it&rsquo;s back</span>}
            <time>{day(item.at)}</time>
          </div>
        </li>
      );
    case 'booking':
      return (
        <li className={styles.item}>
          <div className={styles.itemHead}>
            <strong>Booked <Link href={`/admin/classes/${item.classId}`}>{item.className}</Link></strong>
            <span>{item.seats} {item.seats === 1 ? 'seat' : 'seats'}</span>
            {item.status === 'cancelled' && <span className={`${ui.badge} ${ui.badgeHidden}`}>Cancelled</span>}
            <time>{day(item.at)}</time>
          </div>
        </li>
      );
    case 'reviewAsked':
      return (
        <li className={styles.item}>
          <div className={styles.itemHead}>
            <strong>Asked for a review</strong>
            <span>{item.how === 'order' ? 'after an order' : item.how === 'class' ? 'after a class' : 'review link sent'}</span>
            <time>{day(item.at)}</time>
          </div>
        </li>
      );
    case 'newsletter':
      return (
        <li className={styles.item}>
          <div className={styles.itemHead}>
            <strong>Joined the email list</strong>
            {item.page && <span>on {item.page}</span>}
            <time>{day(item.at)}</time>
          </div>
        </li>
      );
  }
}

export default async function ContactPage({ params }: { params: Promise<{ key: string }> }) {
  const email = emailFromKey((await params).key);
  if (!email) notFound();
  const detail = await getPerson(getD1(), email);
  if (!detail) notFound();
  const { person: p, timeline, notes } = detail;

  return (
    <div className={styles.page}>
      <div>
        <Link href="/admin/contacts" className={ui.back}>
          <ArrowLeft size={14} aria-hidden="true" /> Contacts
        </Link>
        <div className={styles.who}>
          <span className={styles.avatar} aria-hidden="true">{initials(p.name, p.email)}</span>
          <div>
            <h1 className={ui.title} style={{ fontSize: 'clamp(28px, 4vw, 38px)' }}>{p.name || p.email}</h1>
            <a href={`mailto:${p.email}`} className={styles.email}>{p.email}</a>
          </div>
        </div>
      </div>

      <ul className={styles.stats}>
        {p.firstAt && <li>First seen <strong>{day(p.firstAt)}</strong></li>}
        <li><strong>{p.orders}</strong> {p.orders === 1 ? 'order' : 'orders'}</li>
        {p.spent > 0 && <li><strong>{formatPrice(p.spent)}</strong> spent</li>}
        <li><strong>{p.messages}</strong> {p.messages === 1 ? 'message' : 'messages'}</li>
        {p.reviews > 0 && <li><strong>{p.reviews}</strong> {p.reviews === 1 ? 'review' : 'reviews'}</li>}
      </ul>

      <div className={styles.cols}>
        <section className={styles.panel} aria-labelledby="history-title">
          <h2 id="history-title" className={styles.panelTitle}>History</h2>
          {timeline.length === 0 ? (
            <p className={ui.help}>Nothing yet besides their account.</p>
          ) : (
            <ul className={styles.timeline}>
              {timeline.map((item, i) => <Item key={`${item.kind}-${i}`} item={item} />)}
            </ul>
          )}
        </section>
        <ContactPanel email={p.email} status={p.status} statusSet={p.statusSet} notes={notes} unread={p.unread} newsletter={p.newsletter} reviewLink={!!(await getGoogleReviewLink(getD1()))} />
      </div>
    </div>
  );
}
