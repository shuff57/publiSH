import listStyles from '@/components/admin-ui/Choices.module.css';
import Choices from '@/components/admin-ui/Choices';
import { getD1 } from '@/lib/db';
import Stars from '@/components/Stars';
import ReviewRow from '@/components/admin-ui/ReviewRow';
import { HIDE_REASONS, listEntries, shopRating } from '@/lib/guest-book';
import GoogleReviewCard from '@/components/admin-ui/GoogleReviewCard';
import { getGoogleReviewLink } from '@/lib/review-links';
import ServiceEmailCard from '@/components/admin-ui/ServiceEmailCard';
import { fallbackServiceEmail, forAdmin, getServiceEmail } from '@/lib/service-emails';
import { site } from '@/lib/site';
import { pendingPhotoCount } from '@/lib/review-photos';
import { loadModeration } from '@/lib/reviews';
import { isDropStore } from '@/lib/storefront';
import ProductReviewModeration from './ProductReviewModeration';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Reviews' };
export const dynamic = 'force-dynamic';

export default async function ReviewsPage() {
  const db = getD1();
  const [entries, shop, google, ask, waiting] = await Promise.all([listEntries(db), shopRating(db), getGoogleReviewLink(db), getServiceEmail(db, 'review_request', site().name).catch(() => fallbackServiceEmail('review_request', site().name)), pendingPhotoCount(db)]);
  // A drop shop also has reviews written on its product pages (lib/reviews.ts).
  const product = isDropStore(site()) ? await loadModeration(db) : null;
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
      {product && product.reports.length > 0 && (
        <p className={ui.sub} role="status" style={{ margin: 0 }}>
          <strong>{product.reports.length === 1 ? '1 report is' : `${product.reports.length} reports are`} waiting for you</strong>{' '}
          under <a href="#product-reviews">Product reviews</a> below.
        </p>
      )}
      {waiting > 0 && (
        <p className={ui.sub} role="status" style={{ margin: 0 }}>
          <strong>{waiting === 1 ? '1 photo is' : `${waiting} photos are`} waiting for you.</strong> A buyer&rsquo;s photo shows on
          the piece&rsquo;s page once you approve it. Approve any photo that follows the review rules, whatever the stars;
          decline one that doesn&rsquo;t, and it is deleted.
        </p>
      )}
      <ServiceEmailCard initial={forAdmin(ask)} />
      <GoogleReviewCard url={google ?? ''} />
      {entries.length === 0 ? (
        <div className={ui.empty}>
          <p>
            {ask.enabled
              ? `No reviews yet. Each buyer gets one email asking for a review ${ask.days} days after their order is marked delivered or picked up.`
              : 'No reviews yet. Switch on the review email above and each buyer is asked once, a few days after their order is marked delivered or picked up.'}
          </p>
        </div>
      ) : (
        <Choices as="ul" noun="reviews" labels={entries.map(e => e.name + ' ' + e.orderId)} className={listStyles.list}>
          {entries.map((e) => <ReviewRow key={e.id} entry={e} reasons={HIDE_REASONS} />)}
        </Choices>
      )}
      {product && <ProductReviewModeration {...product} />}
    </div>
  );
}
