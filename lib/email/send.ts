import { sendEmail, type SendEmailResult } from './transport';
import { getD1 } from '@/lib/db';
import { orderGift } from '@/lib/gift-redeem';
import { getSettings } from '@/lib/catalog';
import { orderConfirmation, type OrderConfirmationInput } from './templates/order-confirmation';
import { adminOrderAlert, type AdminOrderAlertInput } from './templates/admin-order-alert';
import { statusUpdate, type StatusUpdateInput } from './templates/status-update';
import { passwordReset } from './templates/password-reset';
import { adminInvite } from './templates/admin-invite';
import { welcome, type WelcomeInput } from './templates/welcome';
import { reviewReportAlert, type ReviewReportAlertInput } from './templates/review-report';
import { privacyRequestConfirm, privacyRequestAlert, type PrivacyRequestAlertInput } from './templates/privacy-request';
import { reviewAlert, reviewPhotoAlert } from './templates/guest-book';
import { newsletterConfirm } from './templates/newsletter';
import { backInStock, backInStockConfirm } from './templates/back-in-stock';
import { intakeDone, joinRequestAlert } from './templates/intake';
import { cardSignIn } from './templates/card-signin';
import { collabReportAlert } from './templates/collab-report';
import { contactMessageAlert } from './templates/contact-message';
import { contactKey } from '@/lib/contacts';
import { bookingAlert, bookingCancelled, bookingConfirmation, bookingMoved, waitlistJoined, waitlistSeat } from './templates/booking';
import type { BookingView, ClassDate } from '@/lib/classes';
import { site, siteTimeZone } from '@/lib/site';
import { LEGAL } from '@/lib/legal';
import { escapeHtml } from './templates/_layout';
import { SITES } from '@/lib/sites';
import { NEWSLETTER_CONFIRM_TTL_DAYS, PRIVACY_CONFIRM_TTL_HOURS, STOCK_CONFIRM_TTL_DAYS } from '@/lib/retention';
import { cleanEmail } from '@/lib/owner-input';
import { siteDomainUrl } from '@/lib/site-domain';
import { orderShipping } from '@/lib/order-shipping';

/** The sign-in address: links to the admin, an account, an order (its session) and a password reset. */
function baseUrl(): string {
  const env = process.env as Record<string, string | undefined>;
  return env.AUTH_URL ?? env.NEXTAUTH_URL ?? env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3400';
}

/** The public address: the site's own domain once one is in use (lib/site-domain.ts), else the same as baseUrl. */
export function publicUrl(): string {
  return siteDomainUrl() ?? baseUrl();
}

/**
 * The maker's address from admin Settings (falls back to ADMIN_NOTIFY_EMAIL). New-order alerts go
 * here, and buyer emails use it as Reply-To so a buyer's reply reaches the maker.
 */
async function adminNotifyEmail(): Promise<string | null> {
  try {
    const s = await getSettings(getD1());
    if (s.makerEmail) return s.makerEmail;
  } catch {
    // Settings table unreachable: fall through to the env value.
  }
  const env = process.env as Record<string, string | undefined>;
  return env.ADMIN_NOTIFY_EMAIL ?? null;
}

export async function sendOrderConfirmation(
  input: Omit<OrderConfirmationInput, 'trackingUrl'> & { viewToken?: string | null }
): Promise<SendEmailResult> {
  const trackingUrl = orderViewUrl(input.order.id, input.viewToken);
  // A shop that quotes shipping afterwards says so in place of "Shipping: Free" (lib/storefront.ts quotedShipping).
  const { order } = input;
  const { quoted: shippingNote, included: shippingIncluded } = await orderShipping(getD1(), order.id, { shippingAmount: order.shippingAmount, taxAmount: order.taxAmount, pickup: order.fulfillment === 'pickup' });
  const content = orderConfirmation({ ...input, order: { ...order, shippingNote, shippingIncluded }, trackingUrl });
  return sendEmail({
    to: input.customer.email,
    ...content,
    kind: 'order_confirmation',
    orderId: input.order.id,
    replyTo: await adminNotifyEmail(),
  });
}

export async function sendAdminOrderAlert(
  input: Omit<AdminOrderAlertInput, 'adminUrl'>
): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) {
    return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  }
  const adminUrl = `${baseUrl()}/admin/orders/${input.order.id}`;
  const content = adminOrderAlert({ ...input, adminUrl });
  return sendEmail({
    to,
    ...content,
    kind: 'admin_alert',
    orderId: input.order.id,
  });
}

/**
 * A message from a drop store's own contact form (app/api/contact), to the maker, with the sender as Reply-To. No
 * address set: nothing is sent, and the message waits in Admin → Contacts.
 */
export async function sendContactMessageAlert(input: { name: string; email: string; message: string }): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  const adminUrl = `${baseUrl()}/admin/contacts/${contactKey(input.email)}`;
  return sendEmail({ to, ...contactMessageAlert({ ...input, adminUrl }), kind: 'admin_alert', replyTo: input.email });
}

/**
 * /orders/[id] is only readable by an admin, the owning logged-in customer, or someone holding the
 * order's view token, so a guest's email link must carry it. Cleared tokens (retention) fall back
 * to the bare link, which then needs a login.
 */
export function orderViewUrl(orderId: number, viewToken?: string | null): string {
  const base = `${baseUrl()}/orders/${orderId}`;
  return viewToken ? `${base}?view=${encodeURIComponent(viewToken)}` : base;
}

/** A quote (lib/quotes.ts) to the person it is for, on the order-email path, with the maker's address as Reply-To. */
export async function sendQuoteEmail(m: { to: string; subject: string; text: string; html: string }): Promise<SendEmailResult> {
  return sendEmail({ ...m, kind: 'quote', replyTo: await adminNotifyEmail() });
}

/**
 * The owner's answer to someone who wrote (app/api/admin/contacts/reply). What they answer back goes to the owner's own
 * address, or to the site's support address when none is set: never to the no-reply address it is sent from.
 */
export async function sendContactReply(m: { to: string; subject: string; text: string; html: string }): Promise<SendEmailResult> {
  return sendEmail({ ...m, kind: 'contact_reply', replyTo: (await adminNotifyEmail()) ?? LEGAL.supportEmail });
}

/**
 * The contact form auto-reply (lib/form-autoreply.ts) on the order-email path, with the maker's address as Reply-To so
 * an answer reaches a person. `logTo` is what email_log records instead of the address (a keyed fingerprint).
 */
export async function sendFormAutoReply(m: { to: string; subject: string; text: string; html: string; logTo: string }): Promise<SendEmailResult> {
  return sendEmail({ ...m, kind: 'form_autoreply', replyTo: await adminNotifyEmail() });
}

export async function sendStatusUpdate(
  input: Omit<StatusUpdateInput, 'trackingUrl'> & { viewToken?: string | null }
): Promise<SendEmailResult> {
  const { viewToken, ...rest } = input;
  const trackingUrl = orderViewUrl(input.order.id, viewToken);
  // The private pickup address and hours only ever go out in this email.
  let pickupDetails = input.pickupDetails?.trim() || null;
  if (input.newStatus === 'ready_for_pickup' && !pickupDetails) {
    try {
      pickupDetails = (await getSettings(getD1())).pickupDetails || null;
    } catch {
      pickupDetails = null;
    }
  }
  const content = statusUpdate({ ...rest, trackingUrl, pickupDetails });
  return sendEmail({
    to: input.customer.email,
    ...content,
    kind: 'status_update',
    orderId: input.order.id,
    replyTo: await adminNotifyEmail(),
  });
}

export async function sendPasswordReset(
  email: string,
  token: string,
  expiresInMinutes = 30
): Promise<SendEmailResult> {
  const resetUrl = `${baseUrl()}/reset-password/${encodeURIComponent(token)}`;
  const content = passwordReset({ email, resetUrl, expiresInMinutes });
  return sendEmail({
    to: email,
    ...content,
    kind: 'password_reset',
    replyTo: await adminNotifyEmail(),
  });
}

/** The one-time link for an invited admin to set their own password (lib/admin-invites.ts). The token rides in the #fragment. */
export async function sendAdminInvite(email: string, token: string, hours = 24): Promise<SendEmailResult> {
  const inviteUrl = `${baseUrl()}/login/invite#${token}`;
  return sendEmail({ to: email, ...adminInvite({ inviteUrl, hours }), kind: 'admin_invite', replyTo: await adminNotifyEmail() });
}

export async function sendWelcome(
  input: Omit<WelcomeInput, 'accountUrl'> & { email: string; accountUrl?: string }
): Promise<SendEmailResult> {
  const accountUrl = input.accountUrl || `${baseUrl()}/account`;
  const content = welcome({ name: input.name, accountUrl });
  return sendEmail({
    to: input.email,
    ...content,
    kind: 'welcome',
    replyTo: await adminNotifyEmail(),
  });
}

export async function sendReviewReportAlert(
  input: Omit<ReviewReportAlertInput, 'adminUrl'>
): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) {
    return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  }
  const adminUrl = `${baseUrl()}/admin/reviews`;
  const content = reviewReportAlert({ ...input, adminUrl });
  return sendEmail({
    to,
    ...content,
    kind: 'admin_alert',
  });
}

export async function sendPrivacyRequestConfirm(
  input: { email: string; type: 'export' | 'delete'; token: string }
): Promise<SendEmailResult> {
  const confirmUrl = `${publicUrl()}/api/privacy/confirm?token=${encodeURIComponent(input.token)}`;
  const content = privacyRequestConfirm({ type: input.type, confirmUrl, ttlHours: PRIVACY_CONFIRM_TTL_HOURS });
  return sendEmail({
    to: input.email,
    ...content,
    kind: 'privacy_confirm',
    replyTo: await adminNotifyEmail(),
  });
}

/** The email-list confirmation (lib/newsletter.ts): join by the link, leave by the other. */
export async function sendNewsletterConfirm(input: { email: string; confirmToken: string; leaveToken: string }): Promise<SendEmailResult> {
  const content = newsletterConfirm({
    confirmUrl: `${publicUrl()}/api/newsletter/confirm?token=${encodeURIComponent(input.confirmToken)}`,
    leaveUrl: `${publicUrl()}/api/newsletter/leave?token=${encodeURIComponent(input.leaveToken)}`,
    ttlDays: NEWSLETTER_CONFIRM_TTL_DAYS,
  });
  return sendEmail({ to: input.email, ...content, kind: 'newsletter_confirm', replyTo: await adminNotifyEmail() });
}

/** The link that confirms an "email me when it's back" alert (lib/stock-notifications.ts). */
export async function sendBackInStockConfirm(input: { email: string; pieceName: string; token: string }): Promise<SendEmailResult> {
  const confirmUrl = `${publicUrl()}/api/notify/confirm?token=${encodeURIComponent(input.token)}`;
  const content = backInStockConfirm({ pieceName: input.pieceName, confirmUrl, ttlDays: STOCK_CONFIRM_TTL_DAYS });
  return sendEmail({ to: input.email, ...content, kind: 'back_in_stock_confirm', replyTo: await adminNotifyEmail() });
}

/**
 * The one restock email. In production it needs the binding: somewhere without it (a scheduled run) it must fail, so the
 * alert stays waiting, rather than print to the log and count as sent.
 */
export async function sendBackInStock(input: { email: string; pieceName: string; slug: string }): Promise<SendEmailResult> {
  const content = backInStock({ pieceName: input.pieceName, pieceUrl: `${publicUrl()}/piece/${encodeURIComponent(input.slug)}` });
  return sendEmail({ to: input.email, ...content, kind: 'back_in_stock', replyTo: await adminNotifyEmail(), requireBinding: process.env.NODE_ENV === 'production' });
}

/** The private booking page's address (lib/classes.ts). */
export const bookingUrl = (token: string) => `${publicUrl()}/booking/${encodeURIComponent(token)}`;

/** To the person who booked, and a note to the owner. */
export async function sendBookingConfirmation(booking: BookingView, token: string): Promise<SendEmailResult> {
  const tz = siteTimeZone();
  // A gift card part (lib/gift-redeem.ts) shows on the price line.
  const gift = await orderGift(getD1(), { bookingId: booking.id }).catch(() => null);
  const giftCents = gift && gift.state !== 'released' ? gift.cents : 0;
  const r = await sendEmail({ to: booking.email, ...bookingConfirmation({ booking, bookingUrl: bookingUrl(token), tz, giftCents }), kind: 'booking_confirmation', replyTo: await adminNotifyEmail() });
  const owner = await adminNotifyEmail();
  if (owner) await sendEmail({ to: owner, ...bookingAlert({ booking, tz, adminUrl: `${baseUrl()}/admin/classes/${booking.cls.id}` }), kind: 'booking_alert' }).catch(() => null);
  return r;
}

/** A booking its person moved to another day: to them, and a note to the owner. */
export async function sendBookingMoved(booking: BookingView, from: ClassDate, token: string): Promise<SendEmailResult> {
  const tz = siteTimeZone();
  const owner = await adminNotifyEmail();
  const r = await sendEmail({ to: booking.email, ...bookingMoved({ booking, from, tz, bookingUrl: bookingUrl(token) }), kind: 'booking_confirmation', replyTo: owner });
  if (owner) await sendEmail({ to: owner, ...bookingMoved({ booking, from, tz, adminUrl: `${baseUrl()}/admin/classes/${booking.cls.id}` }), kind: 'booking_alert' }).catch(() => null);
  return r;
}

/** A cancelled booking: the person (and, when they cancelled it themselves, the owner). */
export async function sendBookingCancelled(booking: BookingView, opts: { byOwner: boolean; refunded: number; refundFailed?: boolean }): Promise<SendEmailResult> {
  const tz = siteTimeZone();
  const r = await sendEmail({ to: booking.email, ...bookingCancelled({ booking, tz, byOwner: opts.byOwner, refunded: opts.refunded }), kind: 'booking_cancelled', replyTo: await adminNotifyEmail() });
  const owner = await adminNotifyEmail();
  if (owner && (!opts.byOwner || opts.refundFailed)) {
    await sendEmail({ to: owner, ...bookingAlert({ booking, tz, adminUrl: `${baseUrl()}/admin/classes/${booking.cls.id}`, cancelled: true, refundFailed: opts.refundFailed }), kind: 'booking_alert' }).catch(() => null);
  }
  return r;
}

/** A waiting list: joined (with the leave link), or seats came free. */
export async function sendWaitlistJoined(to: string, className: string, when: string | null, token: string): Promise<SendEmailResult> {
  return sendEmail({ to, ...waitlistJoined({ className, when, leaveUrl: `${publicUrl()}/api/classes/waitlist/leave?token=${encodeURIComponent(token)}` }), kind: 'waitlist_seat', replyTo: await adminNotifyEmail() });
}

export async function sendWaitlistSeat(to: string, className: string, slug: string, when: string | null, seats: number): Promise<SendEmailResult> {
  return sendEmail({ to, ...waitlistSeat({ className, when, seats, bookUrl: `${publicUrl()}/classes/${encodeURIComponent(slug)}` }), kind: 'waitlist_seat', replyTo: await adminNotifyEmail() });
}

/** Uses a controlled recipient for a staging delivery check when a test inbox is configured. */
function sendOnboardingAlert(kind: 'join_request' | 'intake_done' | 'payment_setup' | 'open_site', content: { subject: string; html: string; text: string }): Promise<SendEmailResult> {
  const testInbox = process.env.SHOP_ENV === 'staging' ? process.env.PUBLISH_ONBOARDING_TEST_INBOX : undefined;
  const to = testInbox ? cleanEmail(testInbox) : SITES.showcase.legal.supportEmail;
  if (!to) return Promise.resolve({ success: false, error: 'Invalid staging onboarding test inbox' });
  return sendEmail({ to, ...content, kind, requireBinding: kind !== 'join_request' });
}

export async function sendPaymentSetupRequest(): Promise<SendEmailResult> {
  const shop = site();
  const text = `The admin for ${shop.name} (${shop.key}, ${LEGAL.siteUrl}) requested help connecting Stripe. Please contact the owner to finish setup. Keep the shop offline until they open it.`;
  return sendOnboardingAlert('payment_setup', {
    subject: 'Payment setup request',
    text,
    html: `<p>${escapeHtml(text)}</p>`,
  });
}

/** The owner of a site still being made is happy with it and asks for it to be opened (lib/open-site.ts). */
export async function sendOpenSiteRequest(): Promise<SendEmailResult> {
  const text = `The owner of ${site().name} (${site().key}, ${LEGAL.siteUrl}) has published their page and asks for the site to be opened to everyone. Go through what is left with them, then open it.`;
  return sendOnboardingAlert('open_site', { subject: `Please open ${site().name}`, text, html: `<p>${escapeHtml(text)}</p>` });
}

/** Tells the platform owner, at publiSH's own support address, that a client finished Get started. */
export async function sendIntakeDone(input: { name: string; progress: { answered: number; total: number } }): Promise<SendEmailResult> {
  const content = intakeDone({ name: input.name, ...input.progress, adminUrl: `${baseUrl()}/admin/get-started` });
  return sendOnboardingAlert('intake_done', content);
}

/**
 * The makers market's one-time sign-in link (lib/market-cards.ts): the same email whether or not the address has a
 * card.
 */
export async function sendCardSignInLink(to: string, link: string, { marketShop = false } = {}): Promise<SendEmailResult> {
  return sendEmail({
    to, ...cardSignIn({ link }), kind: 'card_signin',
    ...(marketShop ? { binding: 'MARKET_SHOP_SIGNIN_EMAIL' } : {}),
  });
}

/** Tells the platform owner, at publiSH's own support address, that a maker reported a collab board post. No names, no post text. */
export async function sendCollabReportAlert(): Promise<SendEmailResult> {
  return sendEmail({ to: SITES.showcase.legal.supportEmail, ...collabReportAlert({ adminUrl: `${baseUrl()}/admin/collab` }), kind: 'collab_report' });
}

/** Tells the platform owner that someone sent the invite-only form (lib/join.ts). Name and kind only. */
export async function sendJoinRequestAlert(input: { name: string; kind: string }): Promise<SendEmailResult> {
  const content = joinRequestAlert({ ...input, adminUrl: `${baseUrl()}/admin` });
  return sendOnboardingAlert('join_request', content);
}

export async function sendPrivacyRequestAlert(
  input: Omit<PrivacyRequestAlertInput, 'adminUrl'>
): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) {
    return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  }
  const adminUrl = `${baseUrl()}/admin/privacy-requests`;
  const content = privacyRequestAlert({ ...input, adminUrl });
  return sendEmail({
    to,
    ...content,
    kind: 'admin_alert',
  });
}

/** The maker's alert for a new Guest Book entry (published already; they can reply or hide it). */
/** To the shop: a review photo waits for approval (app/api/review/[token]/photo). */
export async function sendReviewPhotoAlert(input: { orderId: number; name: string; piece: string }): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  const content = reviewPhotoAlert({ ...input, adminUrl: `${baseUrl()}/admin/reviews` });
  return sendEmail({ to, ...content, kind: 'review_photo_alert', orderId: input.orderId });
}

export async function sendReviewAlert(input: { orderId: number; name: string; rating: number; comment: string }): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  const content = reviewAlert({ ...input, adminUrl: `${baseUrl()}/admin/reviews` });
  return sendEmail({ to, ...content, kind: 'review_alert', orderId: input.orderId });
}
