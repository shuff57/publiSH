import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';

export interface AdminInviteInput {
  inviteUrl: string;
  hours: number;
}

/** "You're invited to help run <site>": the one-time link to set a password (lib/admin-invites.ts). */
export function adminInvite(input: AdminInviteInput): EmailContent {
  const { inviteUrl, hours } = input;
  const name = site().name;
  const subject = `You’re invited to help run ${name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">An admin of ${escapeHtml(name)} invited you to its admin, where pages, orders and settings are kept.</p>
    <p style="margin:0 0 24px 0; font-size:15px; line-height:1.5;">Choose your own password with the button below. The link works once, for ${hours} hours.</p>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(inviteUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">
        Set my password
      </a>
    </p>
    <p style="margin:24px 0 0 0; font-size:12px; color:#666; line-height:1.5;">If you weren’t expecting this, ignore it: nothing happens unless the link is used.</p>
    `,
    subject
  );
  const text = [
    `An admin of ${name} invited you to its admin.`,
    ``,
    `Choose your own password here (works once, for ${hours} hours):`,
    inviteUrl,
    ``,
    `If you weren't expecting this, ignore it.`,
    ``,
    `${name}`,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}
