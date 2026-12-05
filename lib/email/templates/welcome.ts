import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';

export interface WelcomeInput {
  name: string;
  accountUrl: string;
}

export function welcome(input: WelcomeInput): EmailContent {
  const { name, accountUrl } = input;
  const brand = site().name;
  const subject = `Welcome to ${brand}`;

  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 20px 0; font-size:15px; line-height:1.5;">
      Your account is all set. You can now see your order history
      from one place.
    </p>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(accountUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">
        Go to Your Account
      </a>
    </p>
    <p style="margin:24px 0 0 0; font-size:13px; color:#666; line-height:1.5;">
      Thanks for supporting independent artists.
    </p>
    `,
    `Welcome to ${brand}: your account is ready.`
  );

  const text = [
    `Hi ${name},`,
    ``,
    `Your ${brand} account is all set.`,
    `See your order history:`,
    accountUrl,
    ``,
    `Thanks for supporting independent artists.`,
    ``,
    `${brand}`,
  ].join('\n');

  return { subject, html, text: text + textFooter() };
}
