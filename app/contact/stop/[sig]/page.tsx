import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { site } from '@/lib/site';
import { checkAutoReplyStop } from '@/lib/form-autoreply';
import StopButton from '@/app/review/stop/StopButton';
import styles from '@/app/review/[token]/review.module.css';

// "Don't send me these" from a contact form auto-reply (lib/form-autoreply.ts). Its link carries a signed token
// (lib/stop-links.ts), never the address. Opening the link only shows this page: the button does the stopping, so a mail
// scanner that follows links changes nothing. Never indexed. A token this site didn't sign is a 404; one that can't be
// checked (no AUTH_SECRET) still shows the page, and the button says it can't save just now.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Stop these notes', robots: { index: false, follow: false } };

export default async function StopAutoRepliesPage({ params }: { params: Promise<{ sig: string }> }) {
  const { sig } = await params;
  if ((await checkAutoReplyStop(sig)) === 'unknown') notFound();
  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.eyebrow}>Contact form</p>
      <h1 className={styles.title}>Don&rsquo;t send me these</h1>
      <p className={styles.intro}>
        When someone sends a message through {site().name}&rsquo;s contact form, the address they type gets a short note
        that it arrived. Press the button and this address won&rsquo;t get those notes again, whoever types it in. If you
        write to us yourself, we&rsquo;ll still answer.
      </p>
      <StopButton action={`/api/contact/stop/${sig}`} label="Don’t send me these" done="We won’t send these notes to this address again." />
    </div>
  );
}
