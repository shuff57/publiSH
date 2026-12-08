import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';

export interface NewsletterConfirmInput {
  confirmUrl: string;
  leaveUrl: string;
  ttlDays: number;
}

/** Sent to the address typed into an email sign-up (lib/newsletter.ts); it joins only by the link. */
export function newsletterConfirm({ confirmUrl, leaveUrl, ttlDays }: NewsletterConfirmInput): EmailContent {
  const name = site().name;
  const subject = `Confirm your email for ${name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Someone asked to join ${escapeHtml(name)}&rsquo;s email list with this address.</p>
    <p style="margin:0 0 24px 0; font-size:13px; color:#666;">If that was you, confirm below. Nothing is sent to you until you do. The link expires in ${ttlDays} days. If it was not you, ignore this message: the address is deleted once the link expires.</p>
    <p style="margin:24px 0 0 0;">
      <a href="${escapeHtml(confirmUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">
        Join the list
      </a>
    </p>
    <p style="margin:24px 0 0 0; font-size:12px; color:#666;">Keep this email: you can <a href="${escapeHtml(leaveUrl)}" style="color:#666;">leave the list</a> from here at any time.</p>
    `,
    `Confirm your email`
  );
  const text = [
    `Someone asked to join ${name}'s email list with this address.`,
    ``,
    `If that was you, confirm here. Nothing is sent to you until you do. The link expires in ${ttlDays} days:`,
    confirmUrl,
    ``,
    `If it was not you, ignore this message: the address is deleted once the link expires.`,
    ``,
    `Keep this email: you can leave the list from here at any time:`,
    leaveUrl,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}
