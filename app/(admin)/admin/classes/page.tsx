import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { adminComingUp, adminListClasses, type ComingDay } from '@/lib/classes';
import { bookedWords, plainDay, plainHours } from '@/lib/class-words';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { UnfinishedClass } from '@/components/admin-ui/ClassDraft';
import JustAdded from '@/components/admin-ui/JustAdded';
import ClassPeople from '@/components/admin-ui/ClassPeople';
import CartReminderCard, { cartReminderCard } from '@/components/admin-ui/CartReminderCard';
import ui from '../admin-ui.module.css';
import styles from '@/components/admin-ui/Classes.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Classes' };

// Admin → Classes (lib/classes.ts): who is coming next, day by day, before anything else; then the classes themselves.
export default async function AdminClassesPage({ searchParams }: { searchParams: Promise<{ added?: string }> }) {
  if (!site().classes) notFound();
  const db = getD1();
  const [coming, list, reminder] = await Promise.all([adminComingUp(db), adminListClasses(db), site().noShop ? cartReminderCard(db) : null]);
  // The class that was just added (ClassForm.tsx): marked, and brought into sight.
  const added = Number((await searchParams).added) || 0;
  const tz = siteTimeZone();
  // A course's people come to every one of its days: named on the first, and only counted on the others.
  const firstOf = new Map<number, ComingDay>();
  for (const d of coming) if (!firstOf.has(d.classId)) firstOf.set(d.classId, d);

  const card = (d: ComingDay) => {
    const named = d.course ? firstOf.get(d.classId)! : d;
    return (
      <li key={d.id} className={styles.card}>
        <h3 className={styles.day}>
          {plainDay(d.startsAt, tz)}
          <span className={styles.hours}>{plainHours(d.startsAt, d.endsAt, tz)}</span>
        </h3>
        <p className={styles.className}>
          <Link href={`/admin/classes/${d.classId}`}>{d.name}</Link>
          {d.course && ` · day ${d.course.day} of ${d.course.of}`}
          {!d.visible && <> <span className={`${ui.badge} ${ui.badgeHidden}`}>Hidden from your site</span></>}
        </p>
        <p className={styles.count}>
          <strong>{bookedWords(d.coming, d.seats)}</strong>
        </p>
        {named === d ? d.people.length > 0 && <ClassPeople people={d.people} /> : d.coming > 0 && <p className={styles.quiet}>The same people as on {plainDay(named.startsAt, tz)}.</p>}
      </li>
    );
  };

  return (
    <div>
      <div className={ui.head}>
        <h1 className={ui.title}>Classes</h1>
        <Link href="/admin/classes/new" className={ui.primary}>Add a class</Link>
      </div>

      <UnfinishedClass />

      {list.length === 0 && <p className={styles.quiet}>You have no classes yet. Add one, and people can book it on your site.</p>}

      {list.length > 0 && (
        <>
          <section className={styles.part} aria-labelledby="coming-up">
            <h2 id="coming-up" className={styles.partTitle}>Coming up</h2>
            {coming.length ? <ul className={styles.cards}>{coming.map(card)}</ul> : <p className={styles.quiet}>No days to come. Open a class below to add a day.</p>}
          </section>

          <section className={styles.part} aria-labelledby="your-classes">
            <h2 id="your-classes" className={styles.partTitle}>Change a class</h2>
            <ul className={styles.cards}>
              {list.map((c) => (
                <li key={c.id} className={styles.card} data-added={c.id === added || undefined}>
                  <p className={styles.className}>
                    <Link href={`/admin/classes/${c.id}`}>{c.name}</Link>
                    {!c.visible && <> <span className={`${ui.badge} ${ui.badgeHidden}`}>Hidden from your site</span></>}
                    {c.id === added && <> <JustAdded clean="/admin/classes" /></>}
                  </p>
                  <p className={styles.quiet}>
                    {c.priceCents ? `${formatPrice(c.priceCents / 100)} for one person` : 'Free'} ·{' '}
                    {c.next ? `Next: ${plainDay(c.next.startsAt, tz)}, ${plainHours(c.next.startsAt, c.next.endsAt, tz)}` : 'No days to come'}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {/* A site without a shop has no Orders page: its cart reminder (class bookings only) is switched here. */}
      {reminder && <CartReminderCard {...reminder} />}
      <p className={styles.quiet}>
        Do some people come often? Sell several classes together. <Link href="/admin/classes/passes" className={styles.link}>Class passes</Link>
      </p>
    </div>
  );
}
