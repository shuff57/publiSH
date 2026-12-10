import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { adminListClasses } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatWhen } from '@/lib/zoned-time';
import ClassForm from '@/components/admin-ui/ClassForm';
import ui from '../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Classes' };

// Admin → Classes (lib/classes.ts): the site's classes and courses, and a form for a new one.
export default async function AdminClassesPage() {
  if (!site().classes) notFound();
  const list = await adminListClasses(getD1());
  const tz = siteTimeZone();
  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Classes</h1>
          <p className={ui.sub}>Classes people book on a date, and courses booked once for all their dates. Visitors book at /classes.</p>
        </div>
      </div>
      {list.length > 0 && (
        <ul className={ui.rows}>
          {list.map((c) => (
            <li key={c.id} className={ui.row}>
              <Link href={`/admin/classes/${c.id}`} className={ui.rowLink}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>
                    {c.name} {!c.visible && <span className={`${ui.badge} ${ui.badgeHidden}`}>Hidden</span>}
                  </span>
                  <span className={ui.rowMeta}>
                    {c.kind === 'course' ? 'Course' : 'Class'} · {c.priceCents ? formatPrice(c.priceCents / 100) : 'Free'} · {c.booked} booked ·{' '}
                    {c.next ? `next ${formatWhen(c.next, tz)}` : 'no dates to come'}
                  </span>
                </span>
              </Link>
              <CaretRight size={16} aria-hidden="true" />
            </li>
          ))}
        </ul>
      )}
      <section className={ui.section} aria-labelledby="new-class">
        <h2 id="new-class" className={ui.sectionTitle}>New class or course</h2>
        <ClassForm />
      </section>
    </div>
  );
}
