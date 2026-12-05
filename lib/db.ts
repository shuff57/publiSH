import { getCloudflareContext } from '@opennextjs/cloudflare';
import type {
  Product,
  Customer,
  Order,
  OrderItem,
  OrderStatus,
  StockMovement,
  EmailLog,
  EmailKind,
  PasswordResetToken,
  Banner,
  Section,
  AboutHero,
  AboutSection,
  HomeButton,
  HomeHero,
  HomeSection,
  HomeBrandStripItem,
  HomeBrandStrip,
  Review,
  ReviewReply,
} from './types';
import { parseJsonField } from './utils';

// Augment CloudflareEnv to include DB binding
declare global {
  interface CloudflareEnv {
    DB: D1Database;
  }
}

export function getD1(): D1Database {
  const ctx = getCloudflareContext();
  return ctx.env.DB as D1Database;
}

export function dbProductToProduct(row: Record<string, unknown>): Product {
  return {
    id: row.id as number,
    slug: row.slug as string,
    name: row.name as string,
    price: row.price as number,
    stockQty: (row.stock_qty as number) ?? 0,
    images: parseJsonField<string[]>(row.images as string | null),
    description: (row.description as string | null) ?? null,
    sizes: parseJsonField<string[]>(row.sizes as string | null),
    note: (row.note as string | null) ?? null,
    quickFacts: parseJsonField<string[]>(row.quick_facts as string | null),
    conditionNotes: (row.condition_notes as string | null) ?? null,
    measurements: (row.measurements as string | null) ?? null,
    finalSale: Boolean(row.final_sale),
    category: (row.category as string | null) ?? null,
    position: row.position as number,
    sectionId: (row.section_id as number | null) ?? null,
    archivedAt: (row.archived_at as string | null) ?? null,
  };
}

export function dbBannerToBanner(row: Record<string, unknown>): Banner {
  return {
    text: row.text as string,
    visible: Boolean(row.visible),
    fontFamily: row.font_family as string,
    fontWeight: row.font_weight as number,
    bgColor: (row.bg_color as string | null) ?? '#0A0A0A',
    textColor: (row.text_color as string | null) ?? '#FFFFFF',
    updatedAt: row.updated_at as string,
  };
}

export function dbSectionToSection(row: Record<string, unknown>): Section {
  return {
    id: row.id as number,
    title: row.title as string,
    subtitle: (row.subtitle as string | null) ?? null,
    visible: Boolean(row.visible),
    position: row.position as number,
    fontFamily: (row.font_family as string | null) ?? null,
    fontWeight: (row.font_weight as number | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function dbAboutHeroToAboutHero(row: Record<string, unknown>): AboutHero {
  return {
    eyebrow: (row.eyebrow as string | null) ?? null,
    heading: row.heading as string,
    subheading: (row.subheading as string | null) ?? null,
    updatedAt: row.updated_at as string,
  };
}

export function dbAboutSectionToAboutSection(row: Record<string, unknown>): AboutSection {
  return {
    id: row.id as number,
    heading: row.heading as string,
    body: row.body as string,
    imageUrl: (row.image_url as string | null) ?? null,
    imageAlt: (row.image_alt as string | null) ?? null,
    imageLeft: Boolean(row.image_left),
    visible: Boolean(row.visible),
    position: row.position as number,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function parseButtons(raw: unknown): HomeButton[] {
  const arr = parseJsonField<unknown>((raw as string | null) ?? null);
  if (!Array.isArray(arr)) return [];
  return arr
    .filter(
      (b): b is HomeButton =>
        typeof b === 'object' &&
        b !== null &&
        typeof (b as HomeButton).label === 'string' &&
        typeof (b as HomeButton).href === 'string'
    )
    .slice(0, 3);
}

export function dbHomeHeroToHomeHero(row: Record<string, unknown>): HomeHero {
  return {
    eyebrow: (row.eyebrow as string | null) ?? null,
    heading: row.heading as string,
    subheading: (row.subheading as string | null) ?? null,
    imageUrl: (row.image_url as string | null) ?? null,
    imageAlt: (row.image_alt as string | null) ?? null,
    buttons: parseButtons(row.buttons),
    updatedAt: row.updated_at as string,
  };
}

export function dbHomeSectionToHomeSection(row: Record<string, unknown>): HomeSection {
  const kind = row.kind === 'current_drop' ? 'current_drop' : 'image_text';
  const rawProductIds = (row.product_ids as string | null) ?? null;
  let productIds: number[] | null = null;
  if (rawProductIds !== null) {
    const parsed = parseJsonField<unknown>(rawProductIds);
    productIds = Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
      : null;
  }
  return {
    id: row.id as number,
    kind,
    heading: row.heading as string,
    body: row.body as string,
    imageUrl: (row.image_url as string | null) ?? null,
    imageAlt: (row.image_alt as string | null) ?? null,
    imageLeft: Boolean(row.image_left),
    visible: Boolean(row.visible),
    buttons: parseButtons(row.buttons),
    productIds,
    position: row.position as number,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function dbHomeBrandStripToHomeBrandStrip(row: Record<string, unknown>): HomeBrandStrip {
  const arr = parseJsonField<unknown>((row.items as string | null) ?? null);
  const items: HomeBrandStripItem[] = Array.isArray(arr)
    ? arr
        .filter(
          (b): b is HomeBrandStripItem =>
            typeof b === 'object' &&
            b !== null &&
            typeof (b as HomeBrandStripItem).label === 'string' &&
            typeof (b as HomeBrandStripItem).sub === 'string'
        )
        .slice(0, 3)
    : [];
  return {
    items,
    updatedAt: row.updated_at as string,
  };
}

export function dbCustomerToCustomer(row: Record<string, unknown>): Customer {
  return {
    id: row.id as number,
    name: row.name as string,
    email: row.email as string,
    phone: (row.phone as string | null) ?? null,
    address: (row.address as string | null) ?? null,
    createdAt: row.created_at as string,
    passwordHash: (row.password_hash as string | null) ?? null,
    salt: (row.salt as string | null) ?? null,
    googleSub: (row.google_sub as string | null) ?? null,
    emailVerifiedAt: (row.email_verified_at as string | null) ?? null,
  };
}

export function dbOrderToOrder(row: Record<string, unknown>): Order {
  return {
    id: row.id as number,
    customerId: (row.customer_id as number | null) ?? null,
    status: row.status as OrderStatus,
    shippingAddress: (row.shipping_address as string | null) ?? null,
    totalAmount: row.total_amount as number,
    notes: (row.notes as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    trackingCarrier: (row.tracking_carrier as string | null) ?? null,
    trackingNumber: (row.tracking_number as string | null) ?? null,
    viewToken: (row.view_token as string | null) ?? null,
  };
}

export function dbEmailLogToEmailLog(row: Record<string, unknown>): EmailLog {
  return {
    id: row.id as number,
    kind: row.kind as EmailKind,
    toEmail: row.to_email as string,
    orderId: (row.order_id as number | null) ?? null,
    success: Boolean(row.success),
    error: (row.error as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

export function dbPasswordResetTokenToPasswordResetToken(
  row: Record<string, unknown>
): PasswordResetToken {
  return {
    id: row.id as number,
    token: row.token as string,
    email: row.email as string,
    expiresAt: row.expires_at as string,
    consumedAt: (row.consumed_at as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

export function dbOrderItemToOrderItem(row: Record<string, unknown>): OrderItem {
  return {
    id: row.id as number,
    orderId: row.order_id as number,
    productId: row.product_id as number,
    quantity: row.quantity as number,
    unitPrice: row.unit_price as number,
    size: (row.size as string | null) ?? null,
  };
}


export function dbStockMovementToStockMovement(
  row: Record<string, unknown>
): StockMovement {
  return {
    id: row.id as number,
    productId: row.product_id as number,
    delta: row.delta as number,
    reason: (row.reason as string | null) ?? null,
    orderId: (row.order_id as number | null) ?? null,
    createdAt: row.created_at as string,
  };
}

export function dbReviewReplyToReviewReply(row: Record<string, unknown>): ReviewReply {
  return {
    id: row.id as number,
    reviewId: row.review_id as number,
    customerId: (row.customer_id as number | null) ?? null,
    isOwner: Boolean(row.is_owner),
    authorName: (row.author_name as string | null) ?? null,
    body: row.body as string,
    createdAt: row.created_at as string,
    editedAt: (row.edited_at as string | null) ?? null,
  };
}

export function dbReviewToReview(row: Record<string, unknown>, replies: ReviewReply[]): Review {
  return {
    id: row.id as number,
    productId: row.product_id as number,
    customerId: row.customer_id as number,
    authorName: (row.author_name as string) ?? '',
    rating: row.rating as number,
    body: row.body as string,
    verifiedPurchase: Boolean(row.verified_purchase),
    score: (row.score as number) ?? 0,
    myVote: ((row.my_vote as number) ?? 0) as -1 | 0 | 1,
    replies,
    createdAt: row.created_at as string,
    editedAt: (row.edited_at as string | null) ?? null,
  };
}
