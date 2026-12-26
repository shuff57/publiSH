'use client';

// A drop shop's product reviews on its product page: average, list, write / edit / delete your own, "Verified
// Purchase", helpful votes, replies (the shop's too) and reports. It loads itself from /api/reviews/[productId],
// which also says who is looking; on any other site that answers 404 and nothing is drawn. Also on
// /account/reviews/[productId], where a visitor of a site at its own domain can sign in and take part.
import { useState, useEffect, useId } from 'react';
import type { ProductReviewSummary as ReviewSummary, PublicReview as Review, PublicReply as ReviewReply } from '@/lib/reviews';
import { REPLY_MAX_LENGTH, REVIEW_CONTENT_RULES, REVIEW_MAX_LENGTH } from '@/lib/review-rules';
import styles from './Reviews.module.css';

function formatDate(iso: string): string {
  // D1 CURRENT_TIMESTAMP is UTC but has no zone marker — normalize so it
  // parses as UTC and renders in the viewer's local timezone.
  const utc = iso.includes('Z') || iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  return new Date(utc).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function StarDisplay({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <span className={styles.stars} aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className={styles.star}
          data-filled={n <= rating ? 'true' : 'false'}
          style={{ fontSize: size }}
        >
          &#9733;
        </span>
      ))}
    </span>
  );
}

function StarPicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const [hover, setHover] = useState(0);
  return (
    <div className={styles.starPicker}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={styles.starBtn}
          data-selected={n <= (hover || value) ? 'true' : 'false'}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          onClick={() => onChange(n)}
          aria-label={`${n} star`}
        >
          &#9733;
        </button>
      ))}
    </div>
  );
}

async function apiRequest<T>(
  method: string,
  url: string,
  body?: unknown
): Promise<{ data?: T; error?: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as { success: boolean; data?: T; error?: string };
    if (!json.success) return { error: json.error ?? 'Something went wrong' };
    return { data: json.data };
  } catch {
    return { error: 'Something went wrong. Please try again.' };
  }
}

// Report a review or reply to the shop owner. The reason is collected in an inline labelled form.
function ReportControl({ url, replyId, label }: { url: string; replyId?: number; label: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reported, setReported] = useState(false);
  const fieldId = useId();

  async function submit() {
    setBusy(true);
    setError('');
    const { error: err } = await apiRequest<{ reported: boolean }>('POST', url, { replyId, reason });
    setBusy(false);
    if (err) { setError(err); return; }
    setReported(true);
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className={styles.controlBtn}
        onClick={() => setOpen(true)}
        disabled={reported || open}
        aria-expanded={open}
      >
        {reported ? 'Reported' : 'Report'}
      </button>
      <span role="status" className="sr-only">{reported ? `${label} reported. Thank you.` : ''}</span>
      {open && (
        <div className={styles.replyForm}>
          <label htmlFor={fieldId} className="form-label">Why are you reporting this? (optional)</label>
          <textarea
            id={fieldId}
            className={`form-input ${styles.replyTextarea}`}
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
          />
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.replyActions}>
            <button type="button" className={`btn ${styles.btnSm}`} onClick={submit} disabled={busy}>
              {busy ? 'Sending…' : 'Send report'}
            </button>
            <button type="button" className={`btn ${styles.btnSm}`} onClick={() => { setOpen(false); setError(''); }} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// ---- Reply component ----

interface ReplyItemProps {
  reply: ReviewReply;
  productId: number;
  reviewId: number;
  viewer: ReviewSummary['viewer'];
  onUpdate: (summary: ReviewSummary) => void;
}

function ReplyItem({
  reply,
  productId,
  reviewId,
  viewer,
  onUpdate,
}: ReplyItemProps) {
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(reply.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isOwnReply = viewer.isAdmin ? reply.isOwner : reply.mine;
  // Admin can moderate (delete) any reply, but only edit their own.
  const canDelete = isOwnReply || viewer.isAdmin;
  const canReport = viewer.signedIn && !isOwnReply && !viewer.isAdmin;

  const base = `/api/reviews/${productId}/${reviewId}/replies/${reply.id}`;

  async function handleSaveEdit() {
    setSaving(true);
    setError('');
    const { data, error: err } = await apiRequest<ReviewSummary>('PATCH', base, {
      body: editBody,
    });
    setSaving(false);
    if (err) { setError(err); return; }
    setEditing(false);
    if (data) onUpdate(data);
  }

  async function handleDelete() {
    if (!confirm('Delete this reply?')) return;
    const { data, error: err } = await apiRequest<ReviewSummary>('DELETE', base);
    if (err) { setError(err); return; }
    if (data) onUpdate(data);
  }

  return (
    <div className={styles.reply}>
      <div className={styles.replyHeader}>
        <span className={styles.replyAuthor}>
          {reply.authorName}
        </span>
        {reply.isOwner && (
          <span className={`${styles.badge} ${styles.badgeOwner}`}>Owner</span>
        )}
        <span className={styles.replyTime}>{formatDate(reply.createdAt)}</span>
        {reply.editedAt && (
          <span className={styles.replyTime}>edited {formatDate(reply.editedAt)}</span>
        )}
      </div>

      {editing ? (
        <div className={styles.replyForm}>
          <textarea
            aria-label="Edit your reply"
            className={`form-input ${styles.replyTextarea}`}
            value={editBody}
            maxLength={REPLY_MAX_LENGTH}
            onChange={(e) => setEditBody(e.target.value)}
          />
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.replyActions}>
            <button
              className={`btn ${styles.btnSm}`}
              onClick={handleSaveEdit}
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              className={`${styles.btnSm} ${styles.btnOutline}`}
              onClick={() => { setEditing(false); setEditBody(reply.body); }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className={styles.replyText}>{reply.body}</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          {(canDelete || canReport) && (
            <div className={styles.replyControls}>
              {canReport && (
                <ReportControl url={`/api/reviews/${productId}/${reviewId}/report`} replyId={reply.id} label="Reply" />
              )}
              {isOwnReply && (
                <button className={styles.controlBtn} onClick={() => setEditing(true)}>
                  Edit
                </button>
              )}
              {canDelete && (
                <button
                  className={`${styles.controlBtn} ${styles.controlBtnDanger}`}
                  onClick={handleDelete}
                >
                  Delete
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---- Review component ----

interface ReviewItemProps {
  review: Review;
  productId: number;
  viewer: ReviewSummary['viewer'];
  onUpdate: (summary: ReviewSummary) => void;
}

function ReviewItem({
  review,
  productId,
  viewer,
  onUpdate,
}: ReviewItemProps) {
  const [editing, setEditing] = useState(false);
  const [editRating, setEditRating] = useState(review.rating);
  const [editBody, setEditBody] = useState(review.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showReplyForm, setShowReplyForm] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [replyError, setReplyError] = useState('');
  const [replying, setReplying] = useState(false);

  const isAuthor = review.mine;
  const canEdit = isAuthor;
  const canDelete = isAuthor || viewer.isAdmin;
  const canReply = isAuthor || viewer.isAdmin;
  const canReport = viewer.signedIn && !isAuthor && !viewer.isAdmin;

  const reviewBase = `/api/reviews/${productId}/${review.id}`;

  async function handleVote(value: -1 | 0 | 1) {
    // Toggle off if clicking the already-active vote
    const send = review.myVote === value ? 0 : value;
    const { data, error: err } = await apiRequest<ReviewSummary>(
      'POST',
      `${reviewBase}/vote`,
      { value: send }
    );
    setError(err ?? '');
    if (data) onUpdate(data);
  }

  async function handleSaveEdit() {
    setSaving(true);
    setError('');
    const { data, error: err } = await apiRequest<ReviewSummary>('PATCH', reviewBase, {
      rating: editRating,
      body: editBody,
    });
    setSaving(false);
    if (err) { setError(err); return; }
    setEditing(false);
    if (data) onUpdate(data);
  }

  async function handleDelete() {
    const question = isAuthor
      ? 'Delete your review?'
      : 'Delete this review for good? Only for one that breaks the review rules, never because the rating is low.';
    if (!confirm(question)) return;
    const { data, error: err } = await apiRequest<ReviewSummary>('DELETE', reviewBase);
    if (err) { setError(err); return; }
    if (data) onUpdate(data);
  }

  async function handleReply() {
    setReplying(true);
    setReplyError('');
    const { data, error: err } = await apiRequest<ReviewSummary>(
      'POST',
      `${reviewBase}/replies`,
      { body: replyBody }
    );
    setReplying(false);
    if (err) { setReplyError(err); return; }
    setShowReplyForm(false);
    setReplyBody('');
    if (data) onUpdate(data);
  }

  return (
    <div className={styles.reviewItem}>
      {/* Vote column */}
      <div className={styles.voteCol}>
        <button
          className={styles.voteBtn}
          data-active={review.myVote === 1 ? 'true' : 'false'}
          onClick={() => handleVote(1)}
          aria-label="Upvote"
          disabled={!viewer.signedIn}
          title={viewer.signedIn ? undefined : 'Log in to vote'}
        >
          &#9650;
        </button>
        <span className={styles.voteScore}>{review.score}</span>
        <button
          className={styles.voteBtn}
          data-active={review.myVote === -1 ? 'true' : 'false'}
          onClick={() => handleVote(-1)}
          aria-label="Downvote"
          disabled={!viewer.signedIn}
          title={viewer.signedIn ? undefined : 'Log in to vote'}
        >
          &#9660;
        </button>
      </div>

      {/* Review body */}
      <div className={styles.reviewBody}>
        <div className={styles.reviewHeader}>
          <span className={styles.reviewAuthor}>{review.authorName}</span>
          {review.verifiedPurchase && (
            <span className={`${styles.badge} ${styles.badgeVerified}`}>
              Verified Purchase
            </span>
          )}
        </div>

        <div className={styles.reviewMeta}>
          <StarDisplay rating={review.rating} size={13} />
          <span className={styles.reviewTime}>{formatDate(review.createdAt)}</span>
          {review.editedAt && (
            <span className={styles.reviewTime}>edited {formatDate(review.editedAt)}</span>
          )}
        </div>

        {editing ? (
          <>
            <StarPicker value={editRating} onChange={setEditRating} />
            <textarea
              aria-label="Edit your review"
              className={`form-input ${styles.textarea}`}
              value={editBody}
              maxLength={REVIEW_MAX_LENGTH}
              onChange={(e) => setEditBody(e.target.value)}
            />
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <div className={styles.actions}>
              <button
                className={`btn ${styles.btnSm}`}
                onClick={handleSaveEdit}
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                className={`${styles.btnSm} ${styles.btnOutline}`}
                onClick={() => {
                  setEditing(false);
                  setEditRating(review.rating);
                  setEditBody(review.body);
                }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <p className={styles.reviewText}>{review.body}</p>
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <div className={styles.reviewControls}>
              {canEdit && (
                <button className={styles.controlBtn} onClick={() => setEditing(true)}>
                  Edit
                </button>
              )}
              {canDelete && (
                <button
                  className={`${styles.controlBtn} ${styles.controlBtnDanger}`}
                  onClick={handleDelete}
                >
                  Delete
                </button>
              )}
              {canReport && (
                <ReportControl url={`${reviewBase}/report`} label="Review" />
              )}
              {canReply && !showReplyForm && (
                <button
                  className={styles.controlBtn}
                  onClick={() => setShowReplyForm(true)}
                >
                  Reply
                </button>
              )}
            </div>
          </>
        )}

        {/* Replies */}
        {review.replies.length > 0 && (
          <div className={styles.replies}>
            {review.replies.map((reply) => (
              <ReplyItem
                key={reply.id}
                reply={reply}
                productId={productId}
                reviewId={review.id}
                viewer={viewer}
                onUpdate={onUpdate}
              />
            ))}
          </div>
        )}

        {/* Reply form */}
        {showReplyForm && (
          <div className={styles.replyForm}>
            <textarea
              aria-label="Write a reply"
              className={`form-input ${styles.replyTextarea}`}
              placeholder="Write a reply…"
              value={replyBody}
              maxLength={REPLY_MAX_LENGTH}
              onChange={(e) => setReplyBody(e.target.value)}
            />
            {replyError && <p role="alert" className={styles.error}>{replyError}</p>}
            <div className={styles.replyActions}>
              <button
                className={`btn ${styles.btnSm}`}
                onClick={handleReply}
                disabled={replying}
              >
                {replying ? 'Posting…' : 'Post Reply'}
              </button>
              <button
                className={`${styles.btnSm} ${styles.btnOutline}`}
                onClick={() => {
                  setShowReplyForm(false);
                  setReplyBody('');
                  setReplyError('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---- Write review form ----

interface WriteFormProps {
  productId: number;
  onUpdate: (summary: ReviewSummary) => void;
}

function WriteForm({ productId, onUpdate }: WriteFormProps) {
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit() {
    if (rating === 0) { setError('Please select a rating.'); return; }
    if (!body.trim()) { setError('Please write a review.'); return; }
    setSubmitting(true);
    setError('');
    const { data, error: err } = await apiRequest<ReviewSummary>(
      'POST',
      `/api/reviews/${productId}`,
      { rating, body }
    );
    setSubmitting(false);
    if (err) { setError(err); return; }
    setRating(0);
    setBody('');
    if (data) onUpdate(data);
  }

  return (
    <div className={styles.writeSection}>
      <p className={`form-label ${styles.writeLabel}`}>Write a Review</p>
      <StarPicker value={rating} onChange={setRating} />
      <p className={styles.reviewTime}>
        Reviews must be {REVIEW_CONTENT_RULES}. Reviews that break these rules may be removed.
      </p>
      <textarea
        aria-label="Your review"
        className={`form-input ${styles.textarea}`}
        placeholder="Share your experience."
        value={body}
        maxLength={REVIEW_MAX_LENGTH}
        onChange={(e) => setBody(e.target.value)}
      />
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button
          className={`btn ${styles.btnSm}`}
          onClick={handleSubmit}
          disabled={submitting}
        >
          {submitting ? 'Submitting…' : 'Submit Review'}
        </button>
      </div>
    </div>
  );
}

// ---- Root component ----

export default function Reviews({ productId }: { productId: number }) {
  // Keyed, so another product starts afresh.
  return <ProductReviews key={productId} productId={productId} />;
}

function ProductReviews({ productId }: { productId: number }) {
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    fetch(`/api/reviews/${productId}`, { cache: 'no-store' })
      .then(async (res) => {
        if (res.status === 404) return; // no reviews here
        const json = (await res.json()) as { success: boolean; data?: ReviewSummary };
        if (gone) return;
        if (json.success && json.data) setSummary(json.data);
        else setFailed(true);
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
    };
  }, [productId]);

  if (failed) return <p role="alert" className={styles.error}>Reviews couldn&rsquo;t be loaded. Reload the page to try again.</p>;
  if (!summary) return null;
  return <ReviewList productId={productId} summary={summary} onUpdate={setSummary} />;
}

/** The reviews as this viewer sees them (exported for tests). */
export function ReviewList({
  productId,
  summary,
  onUpdate,
}: {
  productId: number;
  summary: ReviewSummary;
  onUpdate: (summary: ReviewSummary) => void;
}) {
  const { viewer } = summary;
  const myReview = summary.reviews.find((r) => r.mine);
  const showWriteForm = viewer.signedIn && !myReview && !viewer.isAdmin && !summary.viewerReviewHidden;

  return (
    <div className={styles.section}>
      <p className={`form-label ${styles.sectionLabel}`}>Customer Reviews</p>

      {/* Summary header */}
      <div className={styles.summary}>
        <span className={styles.avgRating}>
          {summary.count > 0 ? summary.avgRating.toFixed(1) : '—'}
        </span>
        <StarDisplay rating={Math.round(summary.avgRating)} />
        <span className={styles.reviewCount}>
          {summary.count === 0
            ? 'No reviews yet'
            : `${summary.count} review${summary.count === 1 ? '' : 's'}`}
        </span>
      </div>

      {/* Write form / existing review note / login prompt */}
      {showWriteForm && <WriteForm productId={productId} onUpdate={onUpdate} />}

      {summary.viewerReviewHidden && !myReview && (
        <p className={styles.loginPrompt}>
          Your review of this product was hidden by a moderator, so it can&rsquo;t be edited or
          reposted. Contact us if you think that was a mistake.
        </p>
      )}

      {!viewer.signedIn && !viewer.isAdmin && (
        <p className={styles.loginPrompt}>
          {/* A plain link: at the site's own domain everyone is signed out, and this leads to the address that has the
              session (lib/site-domain.ts). That page asks for a sign-in only from someone who needs one. */}
          <a href={`/account/reviews/${productId}`}>Log in</a> to leave a review.
        </p>
      )}

      {/* Review list */}
      {summary.reviews.length === 0 ? (
        <p className={styles.empty}>Be the first to review this product.</p>
      ) : (
        <div className={styles.reviewList}>
          {summary.reviews.map((review) => (
            <ReviewItem
              key={review.id}
              review={review}
              productId={productId}
              viewer={viewer}
              onUpdate={onUpdate}
            />
          ))}
        </div>
      )}
    </div>
  );
}
