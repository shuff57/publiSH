// Product reviews written by signed-in customers, on a drop shop's product pages (lib/storefront.ts). The Guest Book
// (lib/guest-book.ts) is the other kind: a buyer's review of an order, through its private link. Tables:
// product_reviews, review_replies, review_votes (migration 0020), review_reports (0031).
import { dbReviewReplyToReviewReply, dbReviewToReview } from '@/lib/db';
import { displayNameFor } from '@/lib/guest-book';
import type { ReviewReply } from '@/lib/types';

type Row = Record<string, unknown>;

/** A reply as visitors get it: no customer id, only whether it is the viewer's own. */
export interface PublicReply {
  id: number;
  isOwner: boolean;
  mine: boolean;
  authorName: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
}

export interface PublicReview {
  id: number;
  mine: boolean;
  authorName: string;
  rating: number;
  body: string;
  verifiedPurchase: boolean;
  score: number;
  myVote: -1 | 0 | 1;
  replies: PublicReply[];
  createdAt: string;
  editedAt: string | null;
}

export interface ProductReviewSummary {
  avgRating: number;
  count: number;
  reviews: PublicReview[];
  /** The viewer's own review of this product was hidden by a moderator. */
  viewerReviewHidden: boolean;
  viewer: { signedIn: boolean; isAdmin: boolean };
}

export interface ReviewViewer {
  /** Set for a signed-in customer only. */
  customerId?: number;
  isAdmin: boolean;
}

/**
 * The name shown in public: first name and last initial, never the whole name. An account made by a sign-in with no
 * name of its own holds the email address as its name, which must never be shown.
 */
export function reviewerName(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  return !n || n.includes('@') ? 'Customer' : displayNameFor(n);
}

/** A product visitors can see: shown, not archived, not a private listing, not on a draft menu. */
export async function reviewableProduct(db: D1Database, productId: number): Promise<{ id: number; slug: string; name: string } | null> {
  return db
    .prepare(
      `SELECT p.id, p.slug, p.name FROM products p LEFT JOIN menus m ON m.id = p.menu_id
       WHERE p.id = ? AND p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL
         AND (p.menu_id IS NULL OR m.status != 'draft')`
    )
    .bind(productId)
    .first<{ id: number; slug: string; name: string }>();
}

function publicReply(reply: ReviewReply, viewer: ReviewViewer): PublicReply {
  const { id, isOwner, body, createdAt, editedAt } = reply;
  return {
    id,
    isOwner,
    mine: viewer.customerId !== undefined && reply.customerId === viewer.customerId,
    authorName: isOwner ? 'Owner' : reviewerName(reply.authorName),
    body,
    createdAt,
    editedAt,
  };
}

/** Hidden reviews and replies are left out, of the list and of the average. */
export async function getProductReviews(db: D1Database, productId: number, viewer: ReviewViewer): Promise<ProductReviewSummary> {
  const me = viewer.customerId ?? 0;
  const { results: replyRows } = await db
    .prepare(
      `SELECT rr.*, c.name AS author_name FROM review_replies rr LEFT JOIN customers c ON c.id = rr.customer_id
       WHERE rr.hidden = 0 AND rr.review_id IN (SELECT id FROM product_reviews WHERE product_id = ? AND hidden = 0)
       ORDER BY rr.created_at ASC, rr.id ASC`
    )
    .bind(productId)
    .all<Row>();
  const replies = new Map<number, PublicReply[]>();
  for (const row of replyRows) {
    const reviewId = row.review_id as number;
    replies.set(reviewId, [...(replies.get(reviewId) ?? []), publicReply(dbReviewReplyToReviewReply(row), viewer)]);
  }

  const { results: rows } = await db
    .prepare(
      `SELECT pr.*, c.name AS author_name, COALESCE(SUM(rv.value), 0) AS score,
              MAX(CASE WHEN rv.customer_id = ? THEN rv.value ELSE NULL END) AS my_vote
       FROM product_reviews pr
       JOIN customers c ON c.id = pr.customer_id
       LEFT JOIN review_votes rv ON rv.review_id = pr.id
       WHERE pr.product_id = ? AND pr.hidden = 0
       GROUP BY pr.id
       ORDER BY score DESC, pr.created_at DESC, pr.id DESC`
    )
    .bind(me, productId)
    .all<Row>();
  const reviews: PublicReview[] = rows.map((row) => {
    const r = dbReviewToReview(row, []);
    return {
      id: r.id,
      mine: r.customerId === me,
      authorName: reviewerName(r.authorName),
      rating: r.rating,
      body: r.body,
      verifiedPurchase: r.verifiedPurchase,
      score: r.score,
      myVote: r.myVote,
      replies: replies.get(r.id) ?? [],
      createdAt: r.createdAt,
      editedAt: r.editedAt,
    };
  });

  const count = reviews.length;
  const viewerReviewHidden =
    !!me &&
    !!(await db.prepare('SELECT 1 AS x FROM product_reviews WHERE product_id = ? AND customer_id = ? AND hidden = 1').bind(productId, me).first());
  return {
    avgRating: count ? reviews.reduce((sum, r) => sum + r.rating, 0) / count : 0,
    count,
    reviews,
    viewerReviewHidden,
    viewer: { signedIn: !!me, isAdmin: viewer.isAdmin },
  };
}

/** One review or reply in Admin → Reviews. `replyId` null: the review itself. */
export interface ModerationItem {
  reviewId: number;
  replyId: number | null;
  productName: string;
  productSlug: string;
  author: string;
  /** Stars, for a review; null for a reply. */
  rating: number | null;
  body: string;
  hidden: boolean;
  createdAt: string;
}

export interface ModerationReport extends ModerationItem {
  id: number;
  reason: string | null;
  reporter: string | null;
  reportedAt: string;
}

export interface Moderation {
  reports: ModerationReport[];
  shown: ModerationItem[];
  hidden: ModerationItem[];
}

const item = (r: Row): ModerationItem => ({
  reviewId: r.review_id as number,
  replyId: (r.reply_id as number | null) ?? null,
  productName: r.product_name as string,
  productSlug: r.product_slug as string,
  author: r.is_owner ? 'Owner' : ((r.author as string | null) ?? 'a deleted account'),
  rating: (r.rating as number | null) ?? null,
  body: r.body as string,
  hidden: Boolean(r.hidden),
  createdAt: r.created_at as string,
});

// Reviews and replies in one shape. The newest 200 of those showing; everything hidden.
const ITEMS_SQL = `
  SELECT pr.id AS review_id, NULL AS reply_id, p.name AS product_name, p.slug AS product_slug, c.name AS author,
         0 AS is_owner, pr.rating, pr.body, pr.hidden, pr.created_at
    FROM product_reviews pr JOIN products p ON p.id = pr.product_id LEFT JOIN customers c ON c.id = pr.customer_id
  UNION ALL
  SELECT rr.review_id, rr.id, p.name, p.slug, c.name, rr.is_owner, NULL, rr.body, rr.hidden, rr.created_at
    FROM review_replies rr JOIN product_reviews pr ON pr.id = rr.review_id JOIN products p ON p.id = pr.product_id
    LEFT JOIN customers c ON c.id = rr.customer_id`;

export async function loadModeration(db: D1Database): Promise<Moderation> {
  const [reports, shown, hidden] = await Promise.all([
    // Open reports, newest first. The target is the reply when reply_id is set, else the review.
    db
      .prepare(
        `SELECT i.*, rp.id AS report_id, rp.reason, rp.created_at AS reported_at, c.name AS reporter
         FROM review_reports rp
         JOIN (${ITEMS_SQL}) i ON i.review_id = rp.review_id AND COALESCE(i.reply_id, 0) = COALESCE(rp.reply_id, 0)
         LEFT JOIN customers c ON c.id = rp.reporter_customer_id
         WHERE rp.resolved_at IS NULL ORDER BY rp.created_at DESC, rp.id DESC`
      )
      .all<Row>(),
    db.prepare(`SELECT * FROM (${ITEMS_SQL}) WHERE hidden = 0 ORDER BY created_at DESC, review_id DESC LIMIT 200`).all<Row>(),
    db.prepare(`SELECT * FROM (${ITEMS_SQL}) WHERE hidden = 1 ORDER BY created_at DESC, review_id DESC`).all<Row>(),
  ]);
  return {
    reports: reports.results.map((r) => ({
      ...item(r),
      id: r.report_id as number,
      reason: (r.reason as string | null) ?? null,
      reporter: (r.reporter as string | null) ?? null,
      reportedAt: r.reported_at as string,
    })),
    shown: shown.results.map(item),
    hidden: hidden.results.map(item),
  };
}
