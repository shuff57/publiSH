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
import { prepareReviewPhoto } from '@/lib/image-compress';
import type { EntryPhoto } from '@/lib/review-photos';

/** What the buyer sees about their photo: it never shows before the shop approves it (lib/review-photos.ts). */
const PHOTO_STATUS = { pending: 'Your photo is waiting for the shop’s approval.', approved: 'Your photo shows with your review.' } as const;

interface Initial {
  rating: number;
  comment: string;
  quoteOk: boolean;
  pieces: { productId: number; rating: number; comment: string }[];
}

/** The Guest Book form: stars for each piece, the overall experience, a comment, and quote consent. */
export default function ReviewForm({ token, items, displayName, initial, photos = [] }: { token: string; items: ReviewItem[]; displayName: string; initial: Initial | null; photos?: EntryPhoto[] }) {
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
  // Each piece's photo as saved, and one the buyer picked to send with the review.
  const [saved, setSaved] = useState(() => new Map(photos.map((p) => [p.productId, p])));
  const [picked, setPicked] = useState<Map<number, File>>(() => new Map());
  const [photoNotes, setPhotoNotes] = useState<string[]>([]);
  const [sentPhotos, setSentPhotos] = useState(0);

  const pick = (productId: number, file: File | null) =>
    setPicked((m) => {
      const next = new Map(m);
      if (file) next.set(productId, file);
      else next.delete(productId);
      return next;
    });

  async function removePhoto(productId: number, name: string) {
    if (!window.confirm(`Remove your photo of ${name}?`)) return;
    setBusy(true);
    const res = await fetch(`/api/review/${token}/photo?productId=${productId}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) {
      setSaved((m) => {
        const next = new Map(m);
        next.delete(productId);
        return next;
      });
    } else setError(res.status === 429 ? rateLimitedMessage(res.headers.get('Retry-After')) : json.error || 'Could not remove the photo.');
  }

  /** Sends the photos picked for rated pieces, after the review is saved; says which could not go. */
  async function sendPhotos(rated: Set<number>): Promise<{ sent: number; notes: string[] }> {
    const notes: string[] = [];
    let sent = 0;
    for (const [productId, file] of picked) {
      if (!rated.has(productId)) continue;
      const name = items.find((i) => i.productId === productId)?.name ?? 'a piece';
      const body = new FormData();
      body.set('productId', String(productId));
      body.set('photo', await prepareReviewPhoto(file));
      const res = await fetch(`/api/review/${token}/photo`, { method: 'POST', body });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (res.ok && json.success) sent++;
      else notes.push(`Your photo of ${name} could not be added: ${res.status === 429 ? rateLimitedMessage(res.headers.get('Retry-After')) : json.error || 'please try again.'}`);
    }
    return { sent, notes };
  }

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
    if (res.ok && json.success) {
      const { sent, notes } = await sendPhotos(new Set(pieces.filter((p) => p.rating > 0).map((p) => p.productId)));
      setSentPhotos(sent);
      setPhotoNotes(notes);
      setBusy(false);
      setDone(true);
    } else {
      setBusy(false);
      setError(json.error || 'Could not save your review. Please try again.');
    }
  }

  if (done) {
    return (
      <div className={styles.done} role="status">
        <h2 className={styles.doneTitle}>Thank you.</h2>
        <p>Your review is in the Guest Book. You can come back to this link to change it.</p>
        {sentPhotos > 0 && <p>{sentPhotos === 1 ? 'Your photo shows' : 'Your photos show'} once the shop approves {sentPhotos === 1 ? 'it' : 'them'}.</p>}
        {photoNotes.map((n) => <p key={n} className={styles.error}>{n}</p>)}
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
                    <PiecePhoto
                      name={item.name}
                      id={`rv-photo-${item.productId}`}
                      saved={saved.get(item.productId) ?? null}
                      picked={picked.get(item.productId) ?? null}
                      busy={busy}
                      onPick={(f) => pick(item.productId, f)}
                      onRemove={() => removePhoto(item.productId, item.name)}
                    />
                  )}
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

/** A piece's photo: add one, or see whether the saved one shows yet, replace it or remove it. */
function PiecePhoto({ name, id, saved, picked, busy, onPick, onRemove }: { name: string; id: string; saved: EntryPhoto | null; picked: File | null; busy: boolean; onPick: (f: File | null) => void; onRemove: () => void }) {
  return (
    <div className={styles.photo}>
      {saved && !picked && <p className={styles.photoStatus} role="status">{PHOTO_STATUS[saved.status]}</p>}
      {picked ? (
        <p className={styles.photoStatus}>
          {picked.name} goes with your review.{' '}
          <button type="button" className={styles.linkButton} onClick={() => onPick(null)} disabled={busy}>Don&rsquo;t send it</button>
        </p>
      ) : (
        <label className={styles.photoPick} htmlFor={id}>
          {saved ? 'Replace the photo' : 'Add a photo'} <span className={styles.optional}>optional</span>
          <input
            id={id}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={busy}
            aria-label={`${saved ? 'Replace your photo' : 'Add a photo'} of ${name}`}
            onChange={(e) => onPick(e.target.files?.[0] ?? null)}
          />
        </label>
      )}
      {saved && !picked && (
        <button type="button" className={styles.linkButton} onClick={onRemove} disabled={busy}>Remove the photo</button>
      )}
    </div>
  );
}

