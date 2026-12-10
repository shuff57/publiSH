import { getD1 } from '@/lib/db';
import Stars from '@/components/Stars';
import ReviewRow from '@/components/admin-ui/ReviewRow';
import { HIDE_REASONS, listEntries, shopRating } from '@/lib/guest-book';
import GoogleReviewCard from '@/components/admin-ui/GoogleReviewCard';
import { getGoogleReviewLink } from '@/lib/review-links';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Reviews' };
export const dynamic = 'force-dynamic';

export default async function ReviewsPage() {
  const db = getD1();
  const [entries, shop, google] = await Promise.all([listEntries(db), shopRating(db), getGoogleReviewLink(db)]);
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 820, paddingBottom: 96 }}>
      <div className={ui.head} style={{ marginBottom: 8 }}>
        <div>
          <h1 className={ui.title}>Reviews</h1>
          <p className={ui.sub}>
            The Guest Book, newest first. Reviews go live as soon as they&rsquo;re sent. Reply to any of them; hide a
            review&rsquo;s words only if it breaks a rule. A low rating is never a reason, and its stars always count.
          </p>
        </div>
        {shop.count > 0 && <Stars value={shop.average} count={shop.count} size={16} />}
      </div>
      <GoogleReviewCard url={google ?? ''} />
      {entries.length === 0 ? (
        <div className={ui.empty}>
          <p>No reviews yet. Each buyer gets one email asking for a review 7 days after their order is marked delivered.</p>
        </div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 14 }}>
          {entries.map((e) => <ReviewRow key={e.id} entry={e} reasons={HIDE_REASONS} />)}
        </ul>
      )}
    </div>
  );
}
