import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';

/**
 * To the platform owner when a maker reports a post on the makers' collab board (lib/collab.ts reportPost). Short and
 * plain: nothing the makers typed goes in it, only the link to the Collab tab, where the post, its photo and who
 * reported it are behind the owner's sign-in.
 */
export function collabReportAlert(input: { adminUrl: string }): EmailContent {
  const subject = 'A post on the collab board was reported';
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">A maker reported a post on the collab board. It is hidden until you restore or delete it.</p>
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(input.adminUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">Open the Collab tab</a></p>
    `,
    subject
  );
  const text = ['A maker reported a post on the collab board. It is hidden until you restore or delete it.', '', `Open the Collab tab: ${input.adminUrl}`].join('\n');
  return { subject, html, text: text + textFooter() };
}
