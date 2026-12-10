import { sendEmail, type SendEmailResult } from './transport';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { orderConfirmation, type OrderConfirmationInput } from './templates/order-confirmation';
import { adminOrderAlert, type AdminOrderAlertInput } from './templates/admin-order-alert';
import { statusUpdate, type StatusUpdateInput } from './templates/status-update';
import { passwordReset } from './templates/password-reset';
import { welcome, type WelcomeInput } from './templates/welcome';
import { reviewReportAlert, type ReviewReportAlertInput } from './templates/review-report';
import { privacyRequestConfirm, privacyRequestAlert, type PrivacyRequestAlertInput } from './templates/privacy-request';
import { reviewAlert } from './templates/guest-book';
import { newsletterConfirm } from './templates/newsletter';
import { intakeDone, joinRequestAlert } from './templates/intake';
import { bookingAlert, bookingCancelled, bookingConfirmation, waitlistJoined, waitlistSeat } from './templates/booking';
import type { BookingView } from '@/lib/classes';
import { siteTimeZone } from '@/lib/site';
import { SITES } from '@/lib/sites';
import { NEWSLETTER_CONFIRM_TTL_DAYS, PRIVACY_CONFIRM_TTL_HOURS } from '@/lib/retention';
import { siteDomainUrl } from '@/lib/site-domain';

/** The sign-in address: links to the admin, an account, an order (its session) and a password reset. */
function baseUrl(): string {
  const env = process.env as Record<string, string | undefined>;
  return env.AUTH_URL ?? env.NEXTAUTH_URL ?? env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3400';
}

/** The public address: the site's own domain once one is in use (lib/site-domain.ts), else the same as baseUrl. */
function publicUrl(): string {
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
  const content = orderConfirmation({ ...input, trackingUrl });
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
 * /orders/[id] is only readable by an admin, the owning logged-in customer, or someone holding the
 * order's view token, so a guest's email link must carry it. Cleared tokens (retention) fall back
 * to the bare link, which then needs a login.
 */
export function orderViewUrl(orderId: number, viewToken?: string | null): string {
  const base = `${baseUrl()}/orders/${orderId}`;
  return viewToken ? `${base}?view=${encodeURIComponent(viewToken)}` : base;
}

export async function sendStatusUpdate(
  input: Omit<StatusUpdateInput, 'trackingUrl'> & { viewToken?: string | null }
): Promise<SendEmailResult> {
  const { viewToken, ...rest } = input;
  const trackingUrl = orderViewUrl(input.order.id, viewToken);
  // The private pickup address and hours only ever go out in this email.
  let pickupDetails: string | null = null;
  if (input.newStatus === 'ready_for_pickup') {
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

/** The private booking page's address (lib/classes.ts). */
export const bookingUrl = (token: string) => `${publicUrl()}/booking/${encodeURIComponent(token)}`;

/** To the person who booked, and a note to the owner. */
export async function sendBookingConfirmation(booking: BookingView, token: string): Promise<SendEmailResult> {
  const tz = siteTimeZone();
  const r = await sendEmail({ to: booking.email, ...bookingConfirmation({ booking, bookingUrl: bookingUrl(token), tz }), kind: 'booking_confirmation', replyTo: await adminNotifyEmail() });
  const owner = await adminNotifyEmail();
  if (owner) await sendEmail({ to: owner, ...bookingAlert({ booking, tz, adminUrl: `${baseUrl()}/admin/classes/${booking.cls.id}` }), kind: 'booking_alert' }).catch(() => null);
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

/** Tells the platform owner, at publiSH's own support address, that a client finished Get started. */
export async function sendIntakeDone(input: { name: string; progress: { answered: number; total: number } }): Promise<SendEmailResult> {
  const content = intakeDone({ name: input.name, ...input.progress, adminUrl: `${baseUrl()}/admin/get-started` });
  return sendEmail({ to: SITES.showcase.legal.supportEmail, ...content, kind: 'intake_done' });
}

/** Tells the platform owner that someone sent the invite-only form (lib/join.ts). Name and kind only. */
export async function sendJoinRequestAlert(input: { name: string; kind: string }): Promise<SendEmailResult> {
  const content = joinRequestAlert({ ...input, adminUrl: `${baseUrl()}/admin` });
  return sendEmail({ to: SITES.showcase.legal.supportEmail, ...content, kind: 'join_request' });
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
export async function sendReviewAlert(input: { orderId: number; name: string; rating: number; comment: string }): Promise<SendEmailResult> {
  const to = await adminNotifyEmail();
  if (!to) return { success: false, error: 'ADMIN_NOTIFY_EMAIL not set' };
  const content = reviewAlert({ ...input, adminUrl: `${baseUrl()}/admin/reviews` });
  return sendEmail({ to, ...content, kind: 'review_alert', orderId: input.orderId });
}
