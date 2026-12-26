import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { site } from '@/lib/site';
import { checkCartStop } from '@/lib/cart-reminders';
import StopButton from '@/app/review/stop/StopButton';
import styles from '@/app/review/[token]/review.module.css';

// "Don't send me these" from a cart reminder (lib/cart-reminders.ts). Its link carries a signed token (lib/stop-links.ts),
// never the address. Opening the link only shows this page: the button does the stopping, so a mail scanner that
// follows links changes nothing. Never indexed. A token this site didn't sign is a 404.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Stop cart reminders', robots: { index: false, follow: false } };

export default async function StopCartRemindersPage({ params }: { params: Promise<{ sig: string }> }) {
  const { sig } = await params;
  if ((await checkCartStop(sig)) === 'unknown') notFound();
  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.eyebrow}>Cart reminders</p>
      <h1 className={styles.title}>Don&rsquo;t send me these</h1>
      <p className={styles.intro}>
        {site().name} sends one reminder when someone ticks &ldquo;Email me a reminder if I don&rsquo;t finish&rdquo; at
        checkout. Press the button and this address won&rsquo;t get those reminders again, whoever ticks the box. Order
        and booking emails still come.
      </p>
      <StopButton action={`/api/cart/stop/${sig}`} label="Don’t send me these" done="We won’t send cart reminders to this address again." />
    </div>
  );
}
