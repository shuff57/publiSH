import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';

const LABEL = { export: 'a copy of your data', delete: 'deletion of your data' } as const;

export interface PrivacyRequestConfirmInput {
  type: 'export' | 'delete';
  confirmUrl: string;
  ttlHours: number;
}

/** Sent to the address typed on /privacy/request; nothing is logged or done until the link is clicked. */
export function privacyRequestConfirm(input: PrivacyRequestConfirmInput): EmailContent {
  const { type, confirmUrl, ttlHours } = input;
  const what = LABEL[type];
  const subject = `Confirm your data request: ${site().name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Someone asked us for ${what} held for this email address.</p>
    <p style="margin:0 0 24px 0; font-size:13px; color:#666;">If that was you, confirm below. We then log the request and answer it by hand, aiming within 45 days of the day you submitted the form. The link works once and expires in ${ttlHours} hours. If it was not you, ignore this message: nothing is done and our daily cleanup deletes the request after the link expires.</p>
    <p style="margin:24px 0 0 0;">
      <a href="${escapeHtml(confirmUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">
        Confirm request
      </a>
    </p>
    `,
    `Confirm your data request`
  );
  const text = [
    `Someone asked us for ${what} held for this email address.`,
    ``,
    `If that was you, confirm here. We then log the request and answer it by hand, aiming within 45 days of the day you submitted the form. The link works once and expires in ${ttlHours} hours:`,
    confirmUrl,
    ``,
    `If it was not you, ignore this message: nothing is done and our daily cleanup deletes the request after the link expires.`,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}

export interface PrivacyRequestAlertInput {
  requestId: number;
  email: string;
  type: 'export' | 'delete';
  details: string | null;
  dueDate: string;
  adminUrl: string;
}

/** To the owner when a requester confirms. */
export function privacyRequestAlert(input: PrivacyRequestAlertInput): EmailContent {
  const { requestId, email, type, details, dueDate, adminUrl } = input;
  const subject = `New data request (${type}): ${site().name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">A data request was confirmed from the email link, so the address is verified.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0; font-size:13px;">
      <tr><td style="padding:4px 0; color:#666; width:90px;">Request</td><td>#${requestId} &middot; ${escapeHtml(type)}</td></tr>
      <tr><td style="padding:4px 0; color:#666;">Email</td><td>${escapeHtml(email)}</td></tr>
      <tr><td style="padding:4px 0; color:#666;">Due</td><td>${escapeHtml(dueDate)}</td></tr>
      ${details ? `<tr><td style="padding:4px 0; color:#666; vertical-align:top;">Details</td><td style="white-space:pre-wrap;">${escapeHtml(details)}</td></tr>` : ''}
    </table>
    <p style="margin:24px 0 0 0;">
      <a href="${escapeHtml(adminUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">
        Open privacy requests
      </a>
    </p>
    `,
    `New data request #${requestId}`
  );
  const text = [
    `A data request was confirmed from the email link, so the address is verified.`,
    ``,
    `Request #${requestId}: ${type}`,
    `Email: ${email}`,
    `Due: ${dueDate}`,
    details ? `Details: ${details}` : '',
    ``,
    adminUrl,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  return { subject, html, text };
}
