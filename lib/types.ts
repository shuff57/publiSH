export interface Product {
  id: number;
  slug: string;
  name: string;
  price: number;
  stockQty: number;
  images: string[];
  description: string | null;
  sizes: string[];
  note: string | null;
  quickFacts: string[];
  conditionNotes: string | null;
  measurements: string | null;
  /** Final sale: not returnable (see /returns). */
  finalSale: boolean;
  /** Subcategory label (e.g. "Vests"); null = uncategorised. */
  category: string | null;
  position: number;
  sectionId: number | null;
  archivedAt: string | null;
}

export interface Banner {
  text: string;
  visible: boolean;
  fontFamily: string;
  fontWeight: number;
  bgColor: string;
  textColor: string;
  updatedAt: string;
}

export interface Section {
  id: number;
  title: string;
  subtitle: string | null;
  visible: boolean;
  position: number;
  fontFamily: string | null;
  fontWeight: number | null;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_SECTION_ID = 1;

export interface PageView {
  id: number;
  path: string;
  sessionId: string | null;
  referrer: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface AboutHero {
  eyebrow: string | null;
  heading: string;
  subheading: string | null;
  updatedAt: string;
}

export interface AboutSection {
  id: number;
  heading: string;
  body: string;
  imageUrl: string | null;
  imageAlt: string | null;
  imageLeft: boolean;
  visible: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface HomeButton {
  label: string;
  href: string;
}

export const HOME_MAX_BUTTONS = 3;

export interface HomeHero {
  eyebrow: string | null;
  heading: string;
  subheading: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  buttons: HomeButton[];
  updatedAt: string;
}

export type HomeSectionKind = 'image_text' | 'current_drop';

export interface HomeSection {
  id: number;
  kind: HomeSectionKind;
  heading: string;
  body: string;
  imageUrl: string | null;
  imageAlt: string | null;
  imageLeft: boolean;
  visible: boolean;
  buttons: HomeButton[];
  /** null = auto (all non-archived products); non-null = explicit list in display order */
  productIds: number[] | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface HomeBrandStripItem {
  label: string;
  sub: string;
}

export interface HomeBrandStrip {
  items: HomeBrandStripItem[];
  updatedAt: string;
}

export interface AdminUser {
  id: number;
  email: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

export type ProductFormData = Omit<Product, 'id' | 'position'>;

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export type OrderStatus =
  | 'pending'
  | 'processing'
  /** 4U3D: a pickup order is ready; the buyer gets the private pickup details by email. */
  | 'ready_for_pickup'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export const ORDER_STATUSES: OrderStatus[] = [
  'pending',
  'processing',
  'ready_for_pickup',
  'shipped',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'refunded',
];

/**
 * Statuses that do NOT count as a paid sale (sales totals, verified-purchase eligibility, group
 * paid stamps). Fully refunded orders are not sales; a partial refund keeps its status and still counts.
 */
export const NOT_PAID_STATUSES: OrderStatus[] = ['pending_payment' as OrderStatus, 'cancelled', 'refunded'];
export const NOT_PAID_SQL_LIST = NOT_PAID_STATUSES.map((s) => `'${s}'`).join(', ');

export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  address: string | null;
  createdAt: string;
  passwordHash: string | null;
  salt: string | null;
  googleSub: string | null;
  emailVerifiedAt: string | null;
}

export interface Order {
  id: number;
  customerId: number | null;
  status: OrderStatus;
  shippingAddress: string | null;
  totalAmount: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  trackingCarrier: string | null;
  trackingNumber: string | null;
  viewToken: string | null;
}

export type EmailKind =
  | 'order_confirmation'
  | 'admin_alert'
  | 'status_update'
  | 'password_reset'
  | 'admin_invite'
  | 'welcome'
  | 'back_in_stock'
  | 'back_in_stock_confirm'
  | 'privacy_confirm'
  | 'review_request'
  | 'review_request_class'
  | 'review_link'
  | 'review_alert'
  | 'review_photo_alert'
  // The contact form's "we have your message" note (lib/form-autoreply.ts).
  | 'form_autoreply'
  // The owner's answer from Admin → Messages (lib/contact-replies.ts).
  | 'contact_reply'
  // A quote emailed to the person it is for (lib/quotes.ts).
  | 'quote'
  // A gift card with its code, to its recipient (or the buyer), and the buyer's receipt (lib/gift-cards.ts).
  | 'gift_card'
  | 'gift_card_receipt'
  // To the buyer when their receipt's link changed the card or sent it (app/api/gift-cards/manage).
  | 'gift_card_changed'
  | 'newsletter_confirm'
  // A campaign's test send to the signed-in admin (lib/campaigns.ts); also its daily limit.
  | 'campaign_test'
  | 'intake_done'
  | 'payment_setup'
  // The owner of a site still being made asks the team to open it (lib/open-site.ts).
  | 'open_site'
  | 'join_request'
  // To Left Hand Dev: a site owner switched selling on or off (app/api/publish/selling).
  | 'plan_change'
  // A free card's sign-in link on the makers directory (lib/market-cards.ts).
  | 'card_signin'
  | 'booking_confirmation'
  | 'booking_alert'
  | 'booking_cancelled'
  | 'booking_reminder'
  | 'waitlist_seat'
  // A maker's answer to an idea on publiSH's collab board (lib/collab-relay.ts), sent to the poster.
  | 'collab_reply'
  // To the platform owner: a maker reported a post on the collab board (app/api/makers/collab).
  | 'collab_report'
  // A maker asking another to be credited on a piece they made together (lib/credits.ts), sent to the partner.
  | 'credit_request'
  // A class pass with its code (sent when paid, and again with a new code on request), and its refund (lib/class-passes.ts).
  | 'class_pass'
  | 'class_pass_refund';

export interface EmailLog {
  id: number;
  kind: EmailKind;
  toEmail: string;
  orderId: number | null;
  success: boolean;
  error: string | null;
  createdAt: string;
}

export interface PasswordResetToken {
  id: number;
  token: string;
  email: string;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface OrderItem {
  id: number;
  orderId: number;
  productId: number;
  quantity: number;
  unitPrice: number;
  /** The chosen size ("M"); null when the product has none. */
  size: string | null;
}

export interface StockMovement {
  id: number;
  productId: number;
  delta: number;
  reason: string | null;
  orderId: number | null;
  createdAt: string;
}

export interface OrderWithDetails {
  order: Order;
  customer: Customer | null;
  items: (OrderItem & { productName: string; productSlug: string; finalSale: boolean })[];
}

// ---- Product Reviews ----

export interface ReviewReply {
  id: number;
  reviewId: number;
  customerId: number | null;
  isOwner: boolean;
  authorName: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
}

export interface Review {
  id: number;
  productId: number;
  customerId: number;
  authorName: string;
  rating: number;
  body: string;
  verifiedPurchase: boolean;
  score: number;
  myVote: -1 | 0 | 1;
  replies: ReviewReply[];
  createdAt: string;
  editedAt: string | null;
}

export interface ReviewSummary {
  avgRating: number;
  count: number;
  reviews: Review[];
  /** The viewer's own review for this product was hidden by a moderator. */
  viewerReviewHidden?: boolean;
}

