import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Photo from '@/components/Photo';
import { getD1 } from '@/lib/db';
import { getPublicClass } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatTime, formatWhen } from '@/lib/zoned-time';
import BookForm from './BookForm';
import { getStripeEnv } from '@/lib/stripe';
import styles from '../classes.module.css';
import JsonLd from '@/components/JsonLd';
import { eventsJsonLd } from '@/lib/structured-data';
import { businessAddress } from '@/lib/structured-data-site';
import { siteOrigin } from '@/lib/page-meta';
import { getPageDoc } from '@/lib/site-pages';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  if (!site().classes) return {};
  const c = await getPublicClass(getD1(), (await params).slug);
  return c ? { title: c.name, description: c.summary || undefined } : {};
}

// One class or course: what it is, its dates, and the booking form.
export default async function ClassPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!site().classes) notFound();
  const db = getD1();
  const c = await getPublicClass(db, (await params).slug);
  if (!c) notFound();
  const tz = siteTimeZone();
  // Structured data for search engines (lib/structured-data.ts): one Event per date. The online link is
  // never in it (only people who booked get that).
  const fallbackAddress = c.place ? '' : await businessAddress(db, await getPageDoc(db, 'home').catch(() => null)).catch(() => '');
  const events = eventsJsonLd({ ...c, origin: siteOrigin(), organizer: site().name, fallbackAddress });
  const dates = c.dates.map((d) => ({ id: d.id, when: `${formatWhen(d.startsAt, tz)} – ${formatTime(d.endsAt, tz)}`, left: d.left, online: d.online }));
  return (
    <div className={`site-container ${styles.page}`}>
      <JsonLd data={events} />
      <p className={styles.eyebrow}>{c.kind === 'course' ? 'Course' : 'Class'}</p>
      <h1 className={styles.title}>{c.name}</h1>
      {c.summary && <p className={styles.lede}>{c.summary}</p>}
      <div className={styles.split}>
        <div>
          {c.image && (
            <div className={styles.cardImg} style={{ marginBottom: 24 }}>
              <Photo src={c.image} alt="" sizes="(max-width: 860px) 100vw, 55vw" priority />
            </div>
          )}
          {c.description && <p className={styles.body}>{c.description}</p>}
          <dl className={styles.facts}>
            <dt>Price</dt>
            <dd>{c.priceCents ? `${formatPrice(c.priceCents / 100)} per seat${c.kind === 'course' ? ', for all dates' : ''}` : 'Free'}</dd>
            <dt>Paying</dt>
            <dd>{c.priceCents ? (c.pay === 'online' ? 'Online, when you book' : 'At the class') : 'Nothing to pay'}</dd>
            {c.place && (
              <>
                <dt>Where</dt>
                <dd>{c.place}</dd>
              </>
            )}
            {c.kind === 'course' && (
              <>
                <dt>Dates</dt>
                <dd>
                  {dates.map((d) => (
                    <span key={d.id} style={{ display: 'block' }}>
                      {d.when}
                      {d.online ? ', online' : ''}
                    </span>
                  ))}
                </dd>
              </>
            )}
          </dl>
        </div>
        <BookForm classId={c.id} kind={c.kind} dates={dates} courseLeft={c.courseLeft} open={c.open} cancelHours={c.cancelHours} pay={c.pay} paid={c.priceCents > 0} publishableKey={c.pay === 'online' ? getStripeEnv().publishableKey : null} />
      </div>
    </div>
  );
}
