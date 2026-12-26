import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getReviewContext } from '@/lib/guest-book';
import { getGoogleReviewLink } from '@/lib/review-links';
import { entryPhotos } from '@/lib/review-photos';
import ReviewForm from './ReviewForm';
import styles from './review.module.css';

// The Guest Book form behind an order's private review link (emailed 7 days after delivery, or reached
// from a piece page when signed in). Never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Leave a review', robots: { index: false, follow: false } };

export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = await getReviewContext(getD1(), token);
  if (!ctx) notFound();
  // The site's Google review link, shown to every buyer the same way, before and after they review here,
  // whatever their stars (lib/review-links.ts: no review gating).
  const google = await getGoogleReviewLink(getD1());
  // Each piece's photo and whether it shows yet (lib/review-photos.ts); the picture itself only shows once approved.
  const photos = ctx.existing ? await entryPhotos(getD1(), ctx.existing.id).catch(() => []) : [];

  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.eyebrow}>The Guest Book</p>
      <h1 className={styles.title}>{ctx.existing ? 'Your review' : 'How was it?'}</h1>
      <p className={styles.intro}>Order #{ctx.orderId}. Rate each piece and the experience overall. It takes a minute.</p>

      {ctx.closed === 'not-delivered' && (
        <p className={styles.note}>You can review this order once it has been delivered or picked up.</p>
      )}
      {ctx.closed === 'too-late' && (
        <p className={styles.note}>
          Reviews for this order are closed. If something is wrong with it, <Link href="/custom">write to the maker</Link>.
        </p>
      )}
      {!ctx.closed && (
        <ReviewForm
          token={token}
          items={ctx.items}
          displayName={ctx.displayName}
          initial={ctx.existing ? { rating: ctx.existing.rating, comment: ctx.existing.comment, quoteOk: ctx.existing.quoteOk, pieces: ctx.existing.pieces } : null}
          photos={photos}
        />
      )}
      {google && (
        <p className={`${styles.note} ${styles.google}`}>
          You can also review us on Google, where it helps other people find us:{' '}
          <a href={google} target="_blank" rel="noopener noreferrer">review us on Google</a>.
        </p>
      )}
      {ctx.existing?.makerReply && (
        <section className={styles.reply} aria-label="The maker's reply">
          <p className={styles.eyebrow}>The maker replied</p>
          <p>{ctx.existing.makerReply}</p>
        </section>
      )}
    </div>
  );
}
