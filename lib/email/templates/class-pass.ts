// Class pass emails (lib/class-passes.ts): the pass with its code (sent once when it's paid, and again with a new code
// when the holder asks), and the refund. Relative imports only: the daily job sends passes too.
import { button, escapeHtml, label, textFooter, wrapHtml, EMAIL, type EmailContent } from './_layout';
import { site } from '../../site';

export type PassMail = EmailContent;

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/**
 * An unlimited (term) pass holds at most this many classes still to come at a time, never two at the same time (owner
 * decision, 2026-12-13). Part of the pass's written terms (passTerms); enforced in lib/class-pass-booking.ts.
 */
export const TERM_UPCOMING_MAX = 3;

/** "5 classes" or "30 days of unlimited classes". */
export function passSize(kind: 'pack' | 'term', credits: number | null, termDays: number | null): string {
  if (kind === 'pack') return `${credits} ${credits === 1 ? 'class' : 'classes'}`;
  return `${termDays} ${termDays === 1 ? 'day' : 'days'} of unlimited classes`;
}

/** A calendar date (YYYY-MM-DD) as "Friday, January 15, 2027". */
export const longDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * The pass's terms, shown on the buy page and in the pass email (the Health Studio Services law wants the cancel right in
 * writing; Civil Code 1812.85). `cancelBy` is the last day to cancel, once it is known (after paying).
 */
export function passTerms(kind: 'pack' | 'term', termDays: number | null, cancelBy?: string | null): string {
  const runs =
    kind === 'pack'
      ? 'The classes on a pack never expire.'
      : `The pass runs ${termDays} ${termDays === 1 ? 'day' : 'days'} from the day you buy it and does not renew itself. It books up to ${TERM_UPCOMING_MAX} classes ahead at a time, one place each, and not two classes at the same time.`;
  const cancel = cancelBy
    ? `You can cancel it for a full refund until the end of ${longDate(cancelBy)} (5 business days), as long as you haven’t booked with it yet: use the Cancel button on your pass page.`
    : 'You can cancel it for a full refund within 5 business days of buying it, as long as you haven’t booked with it yet: use the Cancel button on your pass page.';
  return `${runs} It is for you only: booking with it needs its code and your email. ${cancel} After that, ask us and we refund the part you haven’t used.`;
}

export interface PassMailInput {
  holderName: string;
  passName: string;
  kind: 'pack' | 'term';
  credits: number | null;
  termDays: number | null;
  /** The code, formatted (XXXXX-XXXXX-XXXXX-XXXXX). */
  code: string;
  passUrl: string;
  classesUrl: string;
  /** When a term pass ends (a site-local date), or null for a pack. */
  endsOn: string | null;
  cancelBy: string | null;
  /** A new code asked for: the older code and link no longer work. */
  reissue: boolean;
}

/** To the holder: the pass, its code (the only place it is ever shown), the link to their pass page, and the terms. */
export function passEmail(p: PassMailInput): PassMail {
  const subject = p.reissue ? `Your new code for ${p.passName}` : `Your class pass: ${p.passName}`;
  const size = passSize(p.kind, p.credits, p.termDays);
  const until = p.endsOn ? ` Use it until ${longDate(p.endsOn)}.` : '';
  const lead = p.reissue
    ? `Here is a new code for your pass, as you asked. The old code and the old link to your pass page no longer work.`
    : `Thank you for buying <strong>${escapeHtml(p.passName)}</strong> (${escapeHtml(size)}) at ${escapeHtml(site().name)}.${escapeHtml(until)}`;
  const terms = passTerms(p.kind, p.termDays, p.cancelBy);
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0;">Hi ${escapeHtml(p.holderName)},</p>
    <p style="margin:0 0 20px 0;">${lead}</p>
    ${label('Your pass code')}
    <p style="margin:0 0 8px 0;font-family:monospace;font-size:22px;letter-spacing:0.08em;color:${EMAIL.ink};">${escapeHtml(p.code)}</p>
    <p style="margin:0 0 20px 0;font-size:13px;color:${EMAIL.muted};">To book a class with it, choose “Use a class pass” on the class’s page and enter this code with your email. Keep it to yourself: we never show it again.</p>
    <p style="margin:0 0 20px 0;">${button(p.passUrl, 'Your pass')}</p>
    <p style="margin:0 0 8px 0;font-size:13px;color:${EMAIL.muted};">Your pass page shows what’s left and what you’ve booked, and has the Cancel button. The link is only for you.</p>
    <p style="margin:16px 0 0 0;font-size:13px;color:${EMAIL.muted};">${escapeHtml(terms)}</p>
    `,
    subject
  );
  const text = [
    `Hi ${p.holderName},`,
    '',
    p.reissue
      ? 'Here is a new code for your pass, as you asked. The old code and the old link to your pass page no longer work.'
      : `Thank you for buying ${p.passName} (${size}) at ${site().name}.${until}`,
    '',
    `Your pass code: ${p.code}`,
    'To book a class with it, choose "Use a class pass" on the class’s page and enter this code with your email. Keep it to yourself: we never show it again.',
    '',
    `Your pass (what's left, your bookings, cancel): ${p.passUrl}`,
    `Classes: ${p.classesUrl}`,
    '',
    terms,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}

/** To the holder: their pass was refunded (cancelled by them, or refunded by the client). */
export function passRefundEmail(p: { holderName: string; passName: string; refundCents: number; full: boolean }): PassMail {
  const subject = `Refunded: ${p.passName}`;
  const what = p.full ? 'in full' : 'for the part you hadn’t used';
  const body = `We’ve refunded ${money(p.refundCents)} for ${p.passName}, ${what}, to the card you paid with. It can take 5 to 10 days to show. The pass is closed now: classes already booked with it stay booked, but its code can’t book any more.`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0;">Hi ${escapeHtml(p.holderName)},</p>
    <p style="margin:0 0 16px 0;">${escapeHtml(body)}</p>
    `,
    subject
  );
  return { subject, html, text: [`Hi ${p.holderName},`, '', body].join('\n') + textFooter() };
}
