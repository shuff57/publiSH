import { wrapHtml, escapeHtml, type EmailContent } from './_layout';

/**
 * The makers market's sign-in link (lib/market-cards.ts), to a maker's free card or, for a hosted shop's owner, the
 * makers' collab board (lib/collab.ts). Every address that asks gets this same email, card, shop or neither, so the
 * answer never shows who has one. The link works once, for 15 minutes.
 */
export function cardSignIn(input: { link: string }): EmailContent {
  const subject = 'Your sign-in link for the makers market';
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Here is your link to sign in to publiSH&rsquo;s makers market. This link signs you in to your card or the makers&rsquo; collab board.</p>
    <p style="margin:24px 0;"><a href="${escapeHtml(input.link)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">Sign in</a></p>
    <p style="margin:0 0 8px 0; font-size:13px; color:#666;">It works once, for 15 minutes. No password, no account.</p>
    <p style="margin:0; font-size:13px; color:#666;">If you didn&rsquo;t ask for it, you can ignore this email. Nothing happens without the link.</p>
    `,
    subject
  );
  const text = [
    'Here is your link to sign in to publiSH’s makers market. This link signs you in to your card or the makers’ collab board:',
    '',
    input.link,
    '',
    'It works once, for 15 minutes. No password, no account.',
    'If you didn’t ask for it, you can ignore this email. Nothing happens without the link.',
  ].join('\n');
  return { subject, html, text };
}
