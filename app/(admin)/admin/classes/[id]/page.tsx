import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { adminGetClass } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { hasStripeKeys } from '@/lib/stripe';
import { formatTime, formatWhen, utcToLocalInput } from '@/lib/zoned-time';
import ClassForm from '@/components/admin-ui/ClassForm';
import ClassDates from '@/components/admin-ui/ClassDates';
import ui from '../../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Class' };

export default async function AdminClassPage({ params }: { params: Promise<{ id: string }> }) {
  if (!site().classes) notFound();
  const id = Number((await params).id);
  const c = Number.isInteger(id) ? await adminGetClass(getD1(), id) : null;
  if (!c || c.archivedAt) notFound();
  const tz = siteTimeZone();
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const dates = c.dates.map((d) => ({
    id: d.id,
    when: `${formatWhen(d.startsAt, tz, { year: true })} – ${formatTime(d.endsAt, tz)}`,
    past: d.endsAt <= now,
    cancelled: !!d.cancelledAt,
    taken: d.taken,
    onlineUrl: d.onlineUrl ?? '',
    start: utcToLocalInput(d.startsAt, tz),
  }));
  return (
    <div>
      <Link href="/admin/classes" className={ui.back}>
        <ArrowLeft size={14} aria-hidden="true" /> Classes
      </Link>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>{c.name}</h1>
          <p className={ui.sub}>
            {c.kind === 'course' ? 'A course: people book all its dates at once.' : 'A class: people book one date.'} Visitors see it at{' '}
            <a href={`/classes/${c.slug}`} target="_blank" rel="noreferrer">/classes/{c.slug}</a>. Times are {tz.replace('_', ' ')} time.
          </p>
        </div>
      </div>
      <ClassDates
        classId={c.id}
        kind={c.kind}
        seats={c.seats}
        dates={dates}
        bookings={c.bookings.map((b) => ({ ...b, when: b.dateId ? (dates.find((d) => d.id === b.dateId)?.when ?? '') : 'Whole course' }))}
      />
      <section className={ui.section} aria-labelledby="class-details">
        <h2 id="class-details" className={ui.sectionTitle}>Details</h2>
        <ClassForm
          id={c.id}
          canPayOnline={hasStripeKeys()}
          initial={{ name: c.name, kind: c.kind, summary: c.summary, description: c.description, image: c.image, price: (c.priceCents / 100).toFixed(2), pay: c.pay, seats: String(c.seats), place: c.place, cancelHours: String(c.cancelHours), visible: c.visible }}
        />
      </section>
    </div>
  );
}
