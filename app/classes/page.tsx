import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Photo from '@/components/Photo';
import { getD1 } from '@/lib/db';
import { listPublicClasses } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatWhen } from '@/lib/zoned-time';
import styles from './classes.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Classes' };

// Every class and course people can book (lib/classes.ts), on sites with classes switched on.
export default async function ClassesPage() {
  if (!site().classes) notFound();
  const classes = await listPublicClasses(getD1());
  const tz = siteTimeZone();
  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.eyebrow}>Classes and workshops</p>
      <h1 className={styles.title}>Book a class</h1>
      {classes.length === 0 ? (
        <p className={styles.lede}>No classes are open for booking right now. Check back soon.</p>
      ) : (
        <ul className={styles.list}>
          {classes.map((c) => (
            <li key={c.id}>
              <Link href={`/classes/${c.slug}`} className={styles.card}>
                <span className={styles.cardImg}>{c.image && <Photo src={c.image} alt="" sizes="(max-width: 860px) 100vw, 33vw" />}</span>
                <span className={styles.cardName}>{c.name}</span>
                {c.summary && <span className={styles.meta}>{c.summary}</span>}
                <span className={styles.meta}>
                  {c.kind === 'course' ? `${c.dates.length} dates, from ` : 'Next: '}
                  {c.dates[0] && formatWhen(c.dates[0].startsAt, tz)} · {c.priceCents ? formatPrice(c.priceCents / 100) : 'Free'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
