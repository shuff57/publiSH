'use client';

import { useState } from 'react';
import Link from 'next/link';
import Photo from '@/components/Photo';
import StarInput from '@/components/StarInput';
import type { ReviewItem } from '@/lib/guest-book';
import { REVIEW_CONTENT_RULES } from '@/lib/review-rules';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import styles from './review.module.css';
import { useSite } from '@/components/SiteProvider';

interface Initial {
  rating: number;
  comment: string;
  quoteOk: boolean;
  pieces: { productId: number; rating: number; comment: string }[];
}

/** The Guest Book form: stars for each piece, the overall experience, a comment, and quote consent. */
export default function ReviewForm({ token, items, displayName, initial }: { token: string; items: ReviewItem[]; displayName: string; initial: Initial | null }) {
  const [rating, setRating] = useState(initial?.rating ?? 0);
  const [comment, setComment] = useState(initial?.comment ?? '');
  const brand = useSite();
  const [quoteOk, setQuoteOk] = useState(initial?.quoteOk ?? false);
  const [pieces, setPieces] = useState(() =>
    items.map((i) => {
      const prev = initial?.pieces.find((p) => p.productId === i.productId);
      return { productId: i.productId, rating: prev?.rating ?? 0, comment: prev?.comment ?? '' };
    })
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const setPiece = (i: number, patch: Partial<(typeof pieces)[number]>) => setPieces((l) => l.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rating) {
      setError('Choose 1 to 5 stars for your overall experience.');
      return;
    }
    setBusy(true);
    setError('');
    const res = await fetch(`/api/review/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating, comment, quoteOk, pieces: pieces.filter((p) => p.rating > 0) }),
    });
    if (res.status === 429) {
      setBusy(false);
      setError(rateLimitedMessage(res.headers.get('Retry-After')));
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) setDone(true);
    else setError(json.error || 'Could not save your review. Please try again.');
  }

  if (done) {
    return (
      <div className={styles.done} role="status">
        <h2 className={styles.doneTitle}>Thank you.</h2>
        <p>Your review is in the Guest Book. You can come back to this link to change it.</p>
        <Link href="/" className="btn-outline">Back to the shop</Link>
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      {items.length > 0 && (
        <section className={styles.section} aria-labelledby="rv-pieces">
          <h2 id="rv-pieces" className={styles.sectionTitle}>Your pieces</h2>
          <ul className={styles.pieces}>
            {items.map((item, i) => (
              <li key={item.productId} className={styles.piece}>
                <span className={styles.thumb}><Photo src={item.image} alt="" ratio="4 / 5" sizes="72px" /></span>
                <div className={styles.pieceBody}>
                  <StarInput label={item.name} value={pieces[i].rating} onChange={(n) => setPiece(i, { rating: n })} />
                  {pieces[i].rating > 0 && (
                    <textarea
                      className={styles.input}
                      aria-label={`A few words about ${item.name} (optional)`}
                      placeholder="A few words about this piece (optional)"
                      maxLength={600}
                      rows={2}
                      value={pieces[i].comment}
                      onChange={(e) => setPiece(i, { comment: e.target.value })}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={styles.section} aria-labelledby="rv-overall">
        <h2 id="rv-overall" className={styles.sectionTitle}>Overall</h2>
        <StarInput label={`Your experience with ${brand.name}`} value={rating} onChange={setRating} />
        <label className={styles.label} htmlFor="rv-comment">Tell us how it went <span className={styles.optional}>optional</span></label>
        <textarea id="rv-comment" className={styles.input} rows={5} maxLength={1500} value={comment} onChange={(e) => setComment(e.target.value)} />
        <label className={styles.check}>
          <input type="checkbox" checked={quoteOk} onChange={(e) => setQuoteOk(e.target.checked)} />
          <span>You may quote me on {brand.name}&rsquo;s website and social media.</span>
        </label>
      </section>

      <p className={styles.fine}>
        Shown as <strong>{displayName}</strong>, verified buyer. Reviews must be {REVIEW_CONTENT_RULES}.{' '}
        See the <Link href="/terms">terms</Link> and <Link href="/privacy">privacy</Link> pages.
      </p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className="btn" disabled={busy}>{busy ? 'Sending…' : initial ? 'Update my review' : 'Add to the Guest Book'}</button>
    </form>
  );
}
