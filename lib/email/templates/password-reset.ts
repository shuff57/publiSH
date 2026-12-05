import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';

export interface PasswordResetInput {
  email: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export function passwordReset(input: PasswordResetInput): EmailContent {
  const { resetUrl, expiresInMinutes } = input;
  const name = site().name;
  const subject = `Reset your ${name} password`;

  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Someone — hopefully you — requested a password reset for this email.</p>
    <p style="margin:0 0 24px 0; font-size:15px; line-height:1.5;">
      Click the button below to set a new password. This link expires in
      ${expiresInMinutes} minutes.
    </p>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(resetUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">
        Reset Password
      </a>
    </p>
    <p style="margin:24px 0 0 0; font-size:12px; color:#666; line-height:1.5;">
      If you didn't request this, you can safely ignore this email — your password won't change.
    </p>
    `,
    `Reset your ${name} password`
  );

  const text = [
    `Someone requested a password reset for your ${name} account.`,
    ``,
    `Reset link (expires in ${expiresInMinutes} minutes):`,
    resetUrl,
    ``,
    `If you didn't request this, ignore this email.`,
    ``,
    `${name}`,
  ].join('\n');

  return { subject, html, text: text + textFooter() };
}
