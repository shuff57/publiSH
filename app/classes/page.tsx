import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Photo from '@/components/Photo';
import { getD1 } from '@/lib/db';
import { listPublicClasses } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatDay, formatSpan } from '@/lib/zoned-time';
import styles from './classes.module.css';
import { canonicalAlternates } from '@/lib/canonical';
import { contactPathOf } from '@/lib/contact-path';
import MyBookings, { BookedHint } from '@/components/MyBookings';
import { passesOffered } from '@/lib/class-passes';

export const dynamic = 'force-dynamic';
/** The hours stay on one line; a class that ends on another day is too long for that. */
const Hours = ({ text }: { text: string }) => <span className={text.includes(',') ? undefined : 'on-one-line'}>{text}</span>;
export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Classes', ...(await canonicalAlternates('/classes')) };
}

// Every class and course people can book (lib/classes.ts), on sites with classes switched on.
export default async function ClassesPage() {
  if (!site().classes) notFound();
  const [classes, passes] = await Promise.all([listPublicClasses(getD1()), passesOffered(getD1())]);
  const tz = siteTimeZone();
  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>Book a class</h1>
      <MyBookings />
      {passes && (
        <p className={styles.note} style={{ marginBottom: 28 }}>
          Coming often? <Link href="/classes/passes">Buy a class pass</Link> and book with it instead of paying each time.
        </p>
      )}
      {classes.length === 0 ? (
        <>
          <p className={styles.lede}>No classes are open for booking right now. Check back soon, or ask us when the next one is.</p>
          <Link href={contactPathOf(site())} className="btn">Send us a message</Link>
        </>
      ) : (
        <ul className={styles.list}>
          {classes.map((c) => (
            <li key={c.id}>
              <Link href={`/classes/${c.slug}`} className={styles.card}>
                {c.image && <span className={styles.cardImg}><Photo src={c.image} alt="" sizes="(max-width: 860px) 100vw, 33vw" /></span>}
                <span className={styles.cardName}>{c.name}</span>
                {c.summary && <span className={styles.meta}>{c.summary}</span>}
                <span className={styles.cardFacts}>
                  {c.dates[0] && (
                    <span>
                      {c.kind === 'course' ? `${c.dates.length} days, from ` : 'Next: '}
                      <strong>{formatDay(c.dates[0].startsAt, tz)}</strong>, <Hours text={formatSpan(c.dates[0].startsAt, c.dates[0].endsAt, tz)} />
                    </span>
                  )}
                  <span>{c.priceCents ? <><strong>{formatPrice(c.priceCents / 100)}</strong> a person</> : <strong>Free</strong>}</span>
                </span>
                <span className={`btn ${styles.cardGo}`}>{c.kind === 'course' ? 'See the days and book' : 'Pick a day and book'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {classes.length > 0 && <BookedHint contact={contactPathOf(site())} />}
    </div>
  );
}
