import { wrapHtml, escapeHtml, type EmailContent } from './_layout';
import { site } from '@/lib/site';

export interface ContactMessageAlertInput {
  name: string;
  email: string;
  message: string;
  adminUrl: string;
}

/** To the shop: a message from its own contact form (app/api/contact). Reply-To is the sender. */
export function contactMessageAlert(input: ContactMessageAlertInput): EmailContent {
  const { name, email, message, adminUrl } = input;
  const subject = `New contact message — ${site().name}`;

  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">A new message was sent through your contact form.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0; font-size:13px;">
      <tr><td style="padding:4px 0; color:#666; width:90px;">From</td><td>${escapeHtml(name)}</td></tr>
      <tr><td style="padding:4px 0; color:#666;">Email</td><td><a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></td></tr>
      <tr><td style="padding:4px 0; color:#666; vertical-align:top;">Message</td><td style="white-space:pre-wrap;">${escapeHtml(message)}</td></tr>
    </table>
    <p style="margin:24px 0 0 0; font-size:12px; color:#888;">Reply directly to this email to respond to ${escapeHtml(name)}. It is also in your <a href="${escapeHtml(adminUrl)}">admin contacts</a>.</p>
    `,
    `New contact message from ${name}`
  );

  const text = [
    `New contact message`,
    ``,
    `From: ${name} <${email}>`,
    ``,
    `Message:`,
    message,
    ``,
    `Reply to this email to respond. In your admin: ${adminUrl}`,
  ].join('\n');

  return { subject, html, text };
}
