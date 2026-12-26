import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { lastClassSeats, lastClassTimes } from '@/lib/classes';
import { bookingsOpen } from '@/lib/class-booking-open';
import { site, siteTimeZone } from '@/lib/site';
import { hasStripeKeys } from '@/lib/stripe';
import { visitInfo } from '@/lib/visit-site';
import { toSql, utcToLocalInput } from '@/lib/zoned-time';
import ClassForm from '@/components/admin-ui/ClassForm';
import ui from '../../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Add a class' };

// Admin → Classes → Add a class: one screen, one save (the class and its first day together).
export default async function AdminNewClassPage() {
  if (!site().classes) notFound();
  return (
    <div>
      <Link href="/admin/classes" className={ui.back}>
        <ArrowLeft size={14} aria-hidden="true" /> Classes
      </Link>
      <ClassForm canPayOnline={hasStripeKeys()} open={await bookingsOpen(getD1())} today={utcToLocalInput(toSql(new Date()), siteTimeZone()).slice(0, 10)}
        lastTimes={(await lastClassTimes(getD1(), siteTimeZone())) ?? undefined}
        people={(await lastClassSeats(getD1())) ?? undefined}
        address={((await visitInfo(getD1()))?.address ?? '').replace(/\s*\n\s*/g, ', ').slice(0, 200)} />
    </div>
  );
}
