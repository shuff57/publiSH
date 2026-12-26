// Customer tools 1 (migration 0102): two service messages the client switches on and words in their own name.
// - The review request: the Guest Book email (lib/review-requests.ts), N days after an order is marked delivered.
// - The contact form auto-reply (lib/form-autoreply.ts): "we have your message", to the address typed into the form.
// Customer tools 3 (migration 0105) adds the abandoned-cart reminder's switch, 'cart_reminder' (lib/cart-reminders.ts):
// its words are fixed (the client only switches it on or off), so only `enabled` is ever saved for it.
// Both are about the recipient's own order or message, so they go on the site's normal order-email path (the EMAIL
// binding, From the site's order address), never the newsletter's sender, and never carry offers. The client's words are
// plain text only (no links, no HTML): the email adds the review button and the "don't ask me again" link itself. If a
// reviewer ever judges either one marketing, it moves to the newsletter path under the confirmed-list rule.
// Relative imports only: the Worker's daily cron reads the review request's settings.
import { toSql } from './zoned-time';

export const SERVICE_KINDS = ['review_request', 'form_autoreply', 'cart_reminder'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const isServiceKind = (v: unknown): v is ServiceKind => (SERVICE_KINDS as readonly string[]).includes(v as string);

export const MIN_DAYS = 3;
export const MAX_DAYS = 30;
export const DEFAULT_DAYS = 7;
export const LIMITS = { subject: 120, heading: 120, body: 2000 } as const;

export interface ServiceDraft {
  subject: string;
  /** The review email's heading; '' for the auto-reply, which has none. */
  heading: string;
  body: string;
}

export interface ServiceEmail extends ServiceDraft {
  kind: ServiceKind;
  enabled: boolean;
  /** Days after delivery (review request only; 7 for the auto-reply, unused). */
  days: number;
  /** True while the client has never changed the words (the starter draft in the site's name). */
  starter: boolean;
}

/** The short plain starter draft each one begins as, in the site's name. */
export function starterDraft(kind: ServiceKind, siteName: string): ServiceDraft {
  if (kind === 'review_request')
    return {
      subject: `How was your ${siteName} order?`,
      heading: 'How was it?',
      body: 'Your order arrived a few days ago. If you have a minute, rate each piece and tell us how it went. It goes in our Guest Book, with your first name and last initial.',
    };
  if (kind === 'cart_reminder')
    // Fixed (lib/email/templates/cart-reminder.ts writes the email); shown on the admin card as what goes out.
    return { subject: `You left these in your cart at ${siteName}`, heading: '', body: 'The pieces you chose, a button back to your cart, and why you got it. Nothing else.' };
  return {
    subject: 'We have your message',
    heading: '',
    body: `Thank you for getting in touch with ${siteName}. Your message has reached us, and we will reply as soon as we can.`,
  };
}

type Row = { kind: ServiceKind; enabled: number; enabled_at: string | null; days: number; subject: string | null; heading: string | null; body: string | null };

function fromRow(kind: ServiceKind, row: Row | null | undefined, siteName: string): ServiceEmail & { enabledAt: string | null } {
  const start = starterDraft(kind, siteName);
  const starter = !row || (row.subject === null && row.heading === null && row.body === null);
  return {
    kind,
    enabled: row?.enabled === 1,
    enabledAt: row?.enabled_at ?? null,
    days: row?.days ?? DEFAULT_DAYS,
    subject: row?.subject ?? start.subject,
    heading: kind === 'review_request' ? row?.heading ?? start.heading : '',
    body: row?.body ?? start.body,
    starter,
  };
}

/** Off, with the starter draft: for a page read before migration 0102 is applied (the table isn't there yet). */
export const fallbackServiceEmail = (kind: ServiceKind, siteName: string) => fromRow(kind, null, siteName);

/** One service email's settings (off with the starter draft when the client has never saved it). */
export async function getServiceEmail(db: D1Database, kind: ServiceKind, siteName: string): Promise<ServiceEmail & { enabledAt: string | null }> {
  const row = await db.prepare('SELECT kind, enabled, enabled_at, days, subject, heading, body FROM service_emails WHERE kind = ?').bind(kind).first<Row>();
  return fromRow(kind, row, siteName);
}

/** What the admin card shows (without the switch-on time). */
export const forAdmin = (e: ServiceEmail): ServiceEmail => ({ kind: e.kind, enabled: e.enabled, days: e.days, subject: e.subject, heading: e.heading, body: e.body, starter: e.starter });

/**
 * Characters that show nothing but split a word, so "w\u200Bww." or "disc\u00ADount" would slip past the checks below:
 * zero-width space, non-joiner and joiner (U+200B to U+200D), the soft hyphen (U+00AD), the word joiner (U+2060) and
 * the byte-order mark (U+FEFF). Taken out of what is SAVED (and so sent), not only out of what is checked.
 */
const INVISIBLE = /[\u200b-\u200d\u00ad\u2060\ufeff]/g;
const visible = (v: string) => v.replace(INVISIBLE, '');
/** A single line: no control characters, spaces collapsed. */
const oneLine = (v: unknown) => (typeof v === 'string' ? visible(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');
/** Paragraphs of plain text: tabs and other control characters out, at most one blank line between paragraphs. */
const plainText = (v: unknown) =>
  typeof v === 'string'
    ? visible(v)
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
        .split('\n')
        .map((l) => l.replace(/ +/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : '';
/**
 * Words of an offer. A service message carries none (it would be marketing on the order path), and the review email
 * never offers anything for a review (16 CFR 465, Google's review policy; lib/review-links.ts). Whole words only, so
 * "postcode" or "barcode" don't trip it; "free" before a word, except "free to/of/from" ("feel free to reply"); "offer"
 * only as an offer ("special offer", "offer ends"), so "we offer repairs" passes.
 * Not a security boundary: it keeps an honest client from putting an offer in a service email by mistake.
 */
export const OFFERY =
  /\b(discounts?|coupons?|promo(tion)?s?|vouchers?|rewards?|codes?|(special|exclusive|limited[- ]time|introductory|great|best) offers?|offers? (ends?|expires?|valid)|gift ?cards?|gift certificates?|free gifts?|giveaways?|prize draws?|sales? (on|ends?)|percent (off|on)|off your next|for free|free (?!(to|of|from)\b)\p{L}+)\b|%\s*(off|on)\b/iu;
/**
 * What would turn a plain note into a link or markup in some mail apps: a web address, markup, an email address (@),
 * or anything shaped like a bare domain ("example.com", "shop.co"): letters after the dot, so "12.30" and "$3.50" pass.
 */
const LINKY = /(https?:\/\/|www\.|<[a-z!/]|@|[a-z0-9-]\.[a-z]{2,}\b)/i;
/** What the checks read: invisible characters out, and look-alikes folded (NFKC: full-width "ｗｗｗ" is "www"). */
const forCheck = (v: string) => visible(v).normalize('NFKC');

export type SaveResult = { ok: true } | { ok: false; status: 400; error: string };

/**
 * Saves one service email: on or off, the review request's days (3 to 30), and the words. Switching on (from off) starts
 * the clock: nothing due before then is sent. The words are plain text, without links: the email adds its own.
 */
export async function saveServiceEmail(db: D1Database, input: Record<string, unknown>, now = new Date()): Promise<SaveResult> {
  const kind = input.kind;
  if (!isServiceKind(kind)) return { ok: false, status: 400, error: 'Unknown email.' };
  if (typeof input.enabled !== 'boolean') return { ok: false, status: 400, error: 'Say whether it is on or off.' };
  if (kind === 'cart_reminder') {
    // Fixed words: only the switch is saved (and its clock).
    const at = toSql(now);
    await db
      .prepare(
        `INSERT INTO service_emails (kind, enabled, enabled_at, days, updated_at) VALUES ('cart_reminder', ?, ?, ?, ?)
         ON CONFLICT(kind) DO UPDATE SET
           enabled_at = CASE WHEN excluded.enabled = 1 AND service_emails.enabled = 0 THEN excluded.enabled_at ELSE service_emails.enabled_at END,
           enabled = excluded.enabled, updated_at = excluded.updated_at`
      )
      .bind(input.enabled ? 1 : 0, input.enabled ? at : null, DEFAULT_DAYS, at)
      .run();
    // Switched off: every waiting tick goes now (never sent later if it is switched back on).
    if (!input.enabled) await db.prepare('DELETE FROM checkout_reminders').run().catch(() => {});
    return { ok: true };
  }
  let days = DEFAULT_DAYS;
  if (kind === 'review_request') {
    days = Number(input.days);
    if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) return { ok: false, status: 400, error: `Choose ${MIN_DAYS} to ${MAX_DAYS} days.` };
  }
  const subject = oneLine(input.subject);
  const heading = kind === 'review_request' ? oneLine(input.heading) : '';
  const body = plainText(input.body);
  if (!subject) return { ok: false, status: 400, error: 'Write a subject line.' };
  if (subject.length > LIMITS.subject) return { ok: false, status: 400, error: `Keep the subject to ${LIMITS.subject} characters.` };
  if (kind === 'review_request' && !heading) return { ok: false, status: 400, error: 'Write a heading.' };
  if (heading.length > LIMITS.heading) return { ok: false, status: 400, error: `Keep the heading to ${LIMITS.heading} characters.` };
  if (!body) return { ok: false, status: 400, error: 'Write the message.' };
  if (body.length > LIMITS.body) return { ok: false, status: 400, error: `Keep the message to ${LIMITS.body} characters.` };
  if ([subject, heading, body].some((s) => LINKY.test(forCheck(s))))
    return { ok: false, status: 400, error: 'Plain words only: no web addresses, email addresses or code (a word.word looks like a web address too). The email adds its own links.' };
  if ([subject, heading, body].some((s) => OFFERY.test(forCheck(s))))
    return { ok: false, status: 400, error: 'This email is about their own order or message, so it can’t carry an offer (no discounts, codes or rewards). Put offers in an email to your list instead.' };
  const at = toSql(now);
  await db
    .prepare(
      `INSERT INTO service_emails (kind, enabled, enabled_at, days, subject, heading, body, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(kind) DO UPDATE SET
         enabled_at = CASE WHEN excluded.enabled = 1 AND service_emails.enabled = 0 THEN excluded.enabled_at ELSE service_emails.enabled_at END,
         enabled = excluded.enabled, days = excluded.days, subject = excluded.subject, heading = excluded.heading,
         body = excluded.body, updated_at = excluded.updated_at`
    )
    .bind(kind, input.enabled ? 1 : 0, input.enabled ? at : null, days, subject, heading || null, body, at)
    .run();
  return { ok: true };
}

/** The client's words as paragraphs (split on blank lines; a single line break stays within its paragraph). */
export const paragraphs = (body: string): string[] => body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
