import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Photo from '@/components/Photo';
import { getD1 } from '@/lib/db';
import { getPublicClass } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import Link from 'next/link';
import { directionsHref } from '@/lib/visit';
import { formatDay, formatSpan } from '@/lib/zoned-time';
import { isShortDescription, readFirst, theRest, whoCanCome } from '@/lib/class-words';
import MyBookings from '@/components/MyBookings';
import BookForm from './BookForm';
import { stripeBrowserKeys } from '@/lib/stripe';
import styles from '../classes.module.css';
import JsonLd from '@/components/JsonLd';
import { eventsJsonLd } from '@/lib/structured-data';
import { businessAddress } from '@/lib/structured-data-site';
import { siteOrigin } from '@/lib/page-meta';
import { getPageDoc } from '@/lib/site-pages';
import { shareTarget } from '@/lib/share-target';
import ShareButtons from '@/components/ShareButtons';
import { canonicalAlternates } from '@/lib/canonical';
import { remindersOffered } from '@/lib/cart-reminders';
import { getTaxSettings } from '@/lib/tax';
import { giftCardsUsable } from '@/lib/gift-redeem';
import { passesUsable } from '@/lib/class-passes';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  if (!site().classes) return {};
  const c = await getPublicClass(getD1(), (await params).slug);
  return c ? { title: c.name, description: c.summary || undefined, ...(await canonicalAlternates(`/classes/${c.slug}`)) } : {};
}

// One class or course: what it is, its dates, and the booking form.
export default async function ClassPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ date?: string; seats?: string }> }) {
  if (!site().classes) notFound();
  const db = getD1();
  const c = await getPublicClass(db, (await params).slug);
  if (!c) notFound();
  // A cart reminder's link back (lib/cart-reminders.ts) chooses the date and seats; the form still does the booking.
  const sp = await searchParams;
  const pick = { dateId: /^\d{1,10}$/.test(sp.date ?? '') ? Number(sp.date) : null, seats: /^\d{1,2}$/.test(sp.seats ?? '') ? Number(sp.seats) : null };
  // The unticked "Email me a reminder if I don't finish" box: only while the client has cart reminders on, and only
  // where booking means paying online.
  const remind = c.pay === 'online' && c.priceCents > 0 && (await remindersOffered(db));
  // The "Gift card" field (lib/gift-redeem.ts giftCardsUsable): only where a card can be used, and only for a class
  // paid online (the form shows it for nothing else).
  const giftCards = c.pay === 'online' && c.priceCents > 0 && (await giftCardsUsable(db));
  const tax = c.pay === 'online' && c.priceCents > 0 && (await getTaxSettings(db).then((t) => t.enabled).catch(() => false));
  const tz = siteTimeZone();
  // Structured data for search engines (lib/structured-data.ts): one Event per date. The online link is
  // never in it (only people who booked get that).
  const fallbackAddress = c.place ? '' : await businessAddress(db, await getPageDoc(db, 'home').catch(() => null)).catch(() => '');
  // Share buttons (lib/share-buttons.ts), when they are on for class pages.
  const share = await shareTarget(db, { path: `/classes/${c.slug}`, title: c.name, image: c.image || undefined, where: 'classes' });
  const events = eventsJsonLd({ ...c, origin: siteOrigin(), organizer: site().name, fallbackAddress });
  const dates = c.dates.map((d) => ({ id: d.id, when: `${formatDay(d.startsAt, tz)}, ${formatSpan(d.startsAt, d.endsAt, tz)}`, day: formatDay(d.startsAt, tz), time: formatSpan(d.startsAt, d.endsAt, tz), left: d.left, online: d.online }));
  const stripe = await stripeBrowserKeys();
  const price = c.priceCents ? `${formatPrice(c.priceCents / 100)} a person${c.kind === 'course' ? ', for all dates' : ''}` : 'Free';
  const short = isShortDescription(c.description);
  // The rule about who can come has a line of its own; the rest of a short description stands before it.
  const rule = short ? whoCanCome(c.description) : '';
  const story = rule ? theRest(c.description) : c.description;
  // Its short line stands at the top already, and the two often say the same: the longer one goes under the photo. Not when it
  // says something to know before booking.
  // The photo stays in sight beside the form while what is under it is a line or two (data-short).
  const under = short && !!c.summary && !!story && !readFirst(story);
  return (
    <div className={`site-container ${styles.page} ${styles.one}`} data-short={!c.description || (short && (!under || story.length <= 160)) || undefined}>
      <JsonLd data={events} />
      <p className={styles.back}><Link href="/classes">&larr; All classes</Link></p>
      <h1 className={styles.title}>{c.name}</h1>
      {/* The facts come after the photo, and on a phone after the whole form: the price is said before all of it. */}
      <p className={styles.priceFirst}>{price}{c.priceCents > 0 && (c.pay === 'online' ? '. You pay when you book.' : '. You pay at the class.')}</p>
      <MyBookings />
      {c.summary && <p className={styles.lede}>{c.summary}</p>}
      {/* Who can come and what to bring, before the booking: a rule read afterwards is read too late. A long story waits. */}
      {rule && <p className={`${styles.body} ${styles.before} own-css-only`}>{c.description}</p>}
      {short && story && !(rule && under) && <p className={`${styles.body} ${styles.before} ${rule ? 'plain-only' : under ? 'own-css-only' : ''}`}>{story}</p>}
      {rule && <p className={`${styles.rule} plain-only`}><strong>Who can come</strong> {rule}</p>}
      <div className={styles.split}>
        <div className={styles.about}>
          {c.image && (
            <div className={styles.cardImg} style={{ marginBottom: 24 }}>
              <Photo src={c.image} alt="" sizes="(max-width: 860px) 100vw, 55vw" priority />
            </div>
          )}
          {c.description && !short && <p className={styles.body}>{c.description}</p>}
          {under && <p className={`${styles.body} plain-only`}>{story}</p>}
          <dl className={styles.facts}>
            {/* Said under the name already, where a site has no styles of its own. */}
            <dt className="own-css-only">Price</dt>
            <dd className="own-css-only">{price}</dd>
            <dt className="own-css-only">Paying</dt>
            <dd className="own-css-only">{c.priceCents ? (c.pay === 'online' ? 'Online, when you book' : 'At the class') : 'Nothing to pay'}</dd>
            {c.place && (
              <>
                <dt>Where</dt>
                <dd>
                  {c.place}
                  {/\d/.test(c.place) && (
                    <>
                      {' '}
                      <a href={directionsHref(c.place)} target="_blank" rel="noopener noreferrer" className={styles.directions}>Get directions</a>
                    </>
                  )}
                </dd>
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
          {share && <ShareButtons target={share} label="Share" />}
        </div>
        <BookForm who={short ? '' : whoCanCome(c.description)} classId={c.id} kind={c.kind} dates={dates} courseLeft={c.courseLeft} open={c.open} cancelHours={c.cancelHours} pay={c.pay} priceCents={c.priceCents} paid={c.priceCents > 0} publishableKey={c.pay === 'online' ? stripe.publishableKey : null} stripeAccount={stripe.connectedAccount} remind={remind} pick={pick} giftCards={giftCards} tax={tax} passes={c.kind === 'class' && c.priceCents > 0 && (await passesUsable(db))} />
      </div>
    </div>
  );
}
