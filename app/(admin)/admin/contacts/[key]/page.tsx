import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import Stars from '@/components/Stars';
import { getD1 } from '@/lib/db';
import { formatPrice } from '@/lib/utils';
import { emailFromKey, getPerson, initials, normEmail, type TimelineItem } from '@/lib/contacts';
import { isSettled, listReplies, listThreads, needsAnswer, waitingFirst } from '@/lib/contact-replies';
import { ageInDays } from '@/lib/admin-orders';
import AnswerMark from '../AnswerMark';
import ContactPanel from './ContactPanel';
import ReplyBox from './ReplyBox';
import { getGoogleReviewLink } from '@/lib/review-links';
import { listTags, tagsOf } from '@/lib/contact-tags';
import { listQuotes, MAX_SENDS, paidLate, quoteLink, quoteState } from '@/lib/quotes';
import { site, siteTimeZone } from '@/lib/site';
import { formatRecent, fromSql } from '@/lib/zoned-time';
import QuotePanel, { type QuoteView } from './QuotePanel';
import ui from '../../admin-ui.module.css';
import styles from '../contacts.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Messages' };

/** On the business's own clock: a message sent on Sunday evening never reads as Monday. */
const day = (at: string) => formatRecent(at.replace('T', ' ').slice(0, 19), siteTimeZone());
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
      return null; // In the conversation above.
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
            <span>{item.seats} {item.seats === 1 ? 'place' : 'places'}</span>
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
  const replies = await listReplies(getD1(), p.email);
  const lines = [
    ...timeline.flatMap((t) => (t.kind === 'message' ? [{ you: false, id: `m${t.id}`, at: t.at, text: t.message, answers: t.answers }] : [])),
    ...replies.map((r) => ({ you: true, id: `r${r.id}`, at: r.createdAt, text: r.body, answers: [] })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const last = lines.at(-1);
  const waiting = !!last && needsAnswer({ answered: last.you, settled: isSettled({ status: p.statusSet ? p.status : 'new', updated_at: p.statusAt }, last.at) });
  // How long they wait, and who is next once they have their answer.
  const threads = await listThreads(getD1()).catch(() => null);
  const line = waitingFirst(threads ?? []);
  const since = line.find((t) => t.email === normEmail(p.email))?.since;
  const after = line.find((t) => t.email !== normEmail(p.email));
  const rest = timeline.filter((t) => t.kind !== 'message');
  const [tags, allTags, reviewLink] = await Promise.all([tagsOf(getD1(), p.email), listTags(getD1()), getGoogleReviewLink(getD1())]);
  // Quotes with a pay link (lib/quotes.ts), on a site that sells.
  const quotes: QuoteView[] = site().noShop
    ? []
    : await Promise.all(
        (await listQuotes(getD1(), p.email)).map(async (q) => {
          const state = quoteState(q);
          const link = state === 'open' ? await quoteLink(q.id) : null;
          return {
            id: q.id,
            description: q.description,
            amountCents: q.amountCents,
            fulfillment: q.fulfillment,
            state,
            expires: fromSql(q.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
            sends: q.sends,
            path: link ? `/quote/${link}` : null,
            orderId: q.orderId,
            paidLate: paidLate(q),
            alsoPaidOrderId: q.alsoPaidOrderId,
          };
        })
      );

  return (
    <div className={styles.page}>
      <div>
        <Link href="/admin/contacts" className={ui.back}>
          <ArrowLeft size={16} aria-hidden="true" /> All messages
        </Link>
        <div className={styles.who}>
          <span className={styles.avatar} aria-hidden="true">{initials(p.name, p.email)}</span>
          <div>
            <div className={styles.named}>
              <h1 className={ui.title} style={{ fontSize: 'clamp(28px, 4vw, 38px)' }}>{p.name || p.email}</h1>
              {waiting && <AnswerMark email={p.email} waiting days={since ? ageInDays(since) : 0} />}
            </div>
            <a href={`mailto:${p.email}`} className={styles.email}>{p.email}</a>
          </div>
        </div>
      </div>

      {lines.length > 0 && (
        <ol className={styles.talk} aria-label="Messages, oldest first">
          {lines.map((l) => (
            <li key={l.id} data-you={l.you || undefined}>
              <p className={styles.by}><strong>{l.you ? 'You' : p.name || p.email}</strong> <time>{day(l.at)}</time></p>
              <p className={styles.words}>{l.text}</p>
              {l.answers.length > 0 && (
                <dl className={styles.answers}>
                  {l.answers.map((a) => (
                    <div key={a.label} style={{ display: 'contents' }}>
                      <dt>{a.label}</dt>
                      <dd>{a.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
        </ol>
      )}

      {(p.messages > 0 || p.bookings > 0 || p.orders > 0) && <ReplyBox email={p.email} name={p.name} first={lines.length === 0} answeredAs={waiting ? (p.status === 'new' ? 'talking' : p.status) : undefined} next={after ? { key: after.key, name: after.name || after.email } : threads ? null : undefined} />}

      {rest.length > 0 && (
        <section className={styles.panel} aria-labelledby="history-title">
          <h2 id="history-title" className={styles.restTitle}>What else {p.name.split(/\s+/)[0] || 'they'} did</h2>
          <ul className={styles.timeline}>
            {rest.map((item, i) => <Item key={`${item.kind}-${i}`} item={item} />)}
          </ul>
        </section>
      )}

      {/* Answering is what this page is for: the rest is one press away, in one place. */}
      <details className={styles.more} open={quotes.length > 0 || undefined}>
        <summary>More you can do</summary>
        <div className={styles.panel}>
          <a className={styles.ownMail} href={`mailto:${p.email}`}>Write from my own email app</a>
          <ContactPanel email={p.email} status={p.status} statusSet={p.statusSet} notes={notes} unread={p.unread} newsletter={p.newsletter} reviewLink={!!reviewLink} tags={tags} allTags={allTags.map((t) => ({ id: t.id, name: t.name }))} />
          {!site().noShop && <QuotePanel email={p.email} quotes={quotes} maxSends={MAX_SENDS} />}
        </div>
      </details>
    </div>
  );
}
