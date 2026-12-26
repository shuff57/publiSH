// The request-time sender for class pass emails (lib/class-passes.ts PassSender), on the site's order-email path
// (lib/email/transport.ts). The daily job passes its own, built on the Worker's EMAIL binding (custom-worker.js).
import { sendEmail } from '@/lib/email/transport';
import type { PassSender } from '@/lib/class-passes';

export const sendPassMail: PassSender = async (to, mail, kind) => (await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text, kind })).success;

/** The site's https address for links in pass emails, or null where it isn't one (no links to http). */
export function passBase(): string | null {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
  return /^https:\/\//.test(base) || process.env.NODE_ENV !== 'production' ? base || null : null;
}
