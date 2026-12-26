import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Plus } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { adminGetClass, type AdminClass } from '@/lib/classes';
import { bookingsOpen } from '@/lib/class-booking-open';
import { plainDay, plainHours } from '@/lib/class-words';
import { site, siteTimeZone } from '@/lib/site';
import { hasStripeKeys } from '@/lib/stripe';
import { formatPrice } from '@/lib/utils';
import { toSql, utcToLocalInput } from '@/lib/zoned-time';
import ClassForm, { SeeIt } from '@/components/admin-ui/ClassForm';
import { AddDay, ClassDays, type Booked, type DayView, type Group } from '@/components/admin-ui/ClassDates';
import PostThisSlot from '@/components/admin-ui/PostThisSlot';
import ui from '../../admin-ui.module.css';
import styles from '@/components/admin-ui/Classes.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Class' };

type Booking = AdminClass['bookings'][number];

const booked = (b: Booking): Booked => ({
  id: b.id,
  name: b.name,
  email: b.email,
  phone: b.phone,
  seats: b.seats,
  how: b.passId ? 'Used a class pass' : !b.amountCents ? 'Nothing to pay' : b.pay === 'online' ? 'Paid online' : 'Pays at the class',
  paidOnline: b.pay === 'online' && b.amountCents > 0 && !b.passId,
  note: b.note,
  addedByYou: b.source === 'owner',
});

// One class: who is coming on each of its days, then its details, then one more day.
export default async function AdminClassPage({ params }: { params: Promise<{ id: string }> }) {
  if (!site().classes) notFound();
  const id = Number((await params).id);
  const db = getD1();
  const c = Number.isInteger(id) ? await adminGetClass(db, id) : null;
  if (!c || c.archivedAt) notFound();
  const tz = siteTimeZone();
  const now = toSql(new Date());
  const open = await bookingsOpen(db);
  const course = c.kind === 'course';

  const view = (d: AdminClass['dates'][number]): DayView => ({ id: d.id, day: plainDay(d.startsAt, tz), hours: plainHours(d.startsAt, d.endsAt, tz), begun: d.startsAt <= now, onlineUrl: d.onlineUrl ?? '' });
  const group = (key: string, dateId: number | null, days: DayView[], people: Booking[]): Group => {
    const here = people.filter((b) => b.status === 'booked');
    const coming = here.reduce((n, b) => n + b.seats, 0);
    return { key, dateId, days, coming, left: Math.max(0, c.seats - coming), seats: c.seats, people: here.map(booked), cancelled: people.filter((b) => b.status === 'cancelled').map(booked) };
  };
  const ofDay = (d: AdminClass['dates'][number]) => group(String(d.id), d.id, [view(d)], c.bookings.filter((b) => b.dateId === d.id));

  const kept = c.dates.filter((d) => !d.cancelledAt);
  const next = kept.filter((d) => d.endsAt > now);
  // A course is one group: its people once, with all its days. It is over when its last day is.
  const whole = course && kept.length ? [group('course', null, kept.map(view), c.bookings)] : [];
  const groups = course ? (next.length ? whole : []) : next.map(ofDay);
  const earlier = course ? (next.length ? [] : whole) : kept.filter((d) => d.endsAt <= now).reverse().map(ofDay);
  const off = c.dates.filter((d) => d.cancelledAt);
  // A course is cancelled whole, and its bookings stay with it.
  const called = !course ? off.map(ofDay) : off.length ? [group('called', null, off.map(view), kept.length ? [] : c.bookings)] : [];
  // A day people can still book has not begun; a course is booked until its first day.
  const ahead = course ? (kept[0] && kept[0].startsAt > now ? whole : []) : groups.filter((g) => !g.days[0].begun);
  const bookable = !ahead.length ? 'none' : ahead.some((g) => g.left > 0) ? 'yes' : 'full';
  // A course's days can't change once somebody has booked it (lib/classes.ts addDate).
  const fixed = course && c.bookings.some((b) => b.status === 'booked');
  // The times of the last day, for the next one. One that runs past midnight gives its start only.
  const last = kept.at(-1) ?? c.dates.at(-1);
  const [from, to] = last ? [utcToLocalInput(last.startsAt, tz), utcToLocalInput(last.endsAt, tz)] : [];
  const times = from && to ? { starts: from.slice(11), ends: from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : '' } : undefined;
  const owed = c.bookings.filter((b) => b.refundFailed);

  return (
    <div>
      <Link href="/admin/classes" className={ui.back}>
        <ArrowLeft size={14} aria-hidden="true" /> Classes
      </Link>
      <div className={styles.classHead}>
        <h1 className={ui.title}>{c.name}</h1>
        <p className={styles.quiet}>
          {c.priceCents ? `${formatPrice(c.priceCents / 100)} a person` : 'Free'} · up to {c.seats === 1 ? '1 person' : `${c.seats} people`}
          {course ? ', booked for all its days together' : ' a day'}
          {c.visible ? '' : ' · hidden from your site'}
        </p>
        {/* One line for both, so who is coming starts high on a phone. */}
        <p className={styles.classLinks}>
          {!fixed && <a href="#add-day" className={`${ui.secondary} ${styles.addDay}`}><Plus size={18} weight="bold" aria-hidden="true" /> Add a day</a>}
          {c.visible && ahead.length > 0 && <SeeIt slug={c.slug} className={styles.link} />}
        </p>
      </div>

      {owed.length > 0 && (
        <div className={styles.warn} role="alert" style={{ marginBottom: 24 }}>
          {owed.map((b) => (
            <p key={b.id} style={{ margin: 0 }}>
              {b.name}&rsquo;s money did not go back. Give it back from the account that takes your card payments, or ask us for help.
            </p>
          ))}
        </div>
      )}

      <ClassDays classId={c.id} groups={groups} earlier={earlier} called={called} />
      {c.bookings.length > 0 && (
        <p className={styles.quiet} style={{ marginBottom: 32 }}>
          <a href={`/api/admin/classes/${c.id}/bookings`} download className={styles.link}>Save the list</a> of everyone who booked, to print or open as a table.
        </p>
      )}

      {/* "Post this" to haSHtag (lib/post-this.ts): only with the add-on and its key, and only for a class on the site. */}
      <PostThisSlot kind="class" item={String(c.id)} style={{ marginBottom: 32 }} />

      <section className={styles.part} aria-labelledby="class-details">
        <h2 id="class-details" className={styles.partTitle}>About this class</h2>
        <ClassForm
          id={c.id}
          slug={c.slug}
          open={open}
          bookable={bookable}
          canPayOnline={hasStripeKeys()}
          initial={{
            name: c.name,
            kind: c.kind,
            summary: c.summary,
            description: c.description,
            image: c.image,
            price: c.priceCents ? (c.priceCents / 100).toFixed(2) : '',
            free: !c.priceCents,
            pay: c.pay,
            seats: String(c.seats),
            place: c.place,
            cancelHours: String(c.cancelHours),
            visible: c.visible,
          }}
        />
      </section>

      <AddDay classId={c.id} slug={c.slug} state={{ visible: c.visible, open }} today={utcToLocalInput(now, tz).slice(0, 10)} fixed={fixed} times={times} taken={kept.map((d) => utcToLocalInput(d.startsAt, tz))} />
    </div>
  );
}
