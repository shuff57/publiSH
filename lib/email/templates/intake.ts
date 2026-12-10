import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { site } from '@/lib/site';

/** To the platform owner when a client presses "I'm done" on Get started (lib/site-profile.ts). */
export function intakeDone(input: { name: string; answered: number; total: number; adminUrl: string }): EmailContent {
  const who = input.name || site().name;
  const subject = `${who} finished Get started`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${escapeHtml(who)} pressed &ldquo;I&rsquo;m done&rdquo; on Get started: ${input.answered} of ${input.total} questions answered.</p>
    <p style="margin:0 0 24px 0; font-size:13px; color:#666;">Their answers are in their admin. In the page editor, Your answers &rarr; Fill this page puts them into a page&rsquo;s draft.</p>
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(input.adminUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">See their answers</a></p>
    `,
    subject
  );
  const text = [
    `${who} pressed "I'm done" on Get started: ${input.answered} of ${input.total} questions answered.`,
    '',
    `See their answers: ${input.adminUrl}`,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}

/**
 * To the platform owner when someone sends the invite-only form (lib/join.ts). Only the business name and
 * kind go in the email: the rest of what they typed stays on the board behind the owner's sign-in.
 */
export function joinRequestAlert(input: { name: string; kind: string; adminUrl: string }): EmailContent {
  const subject = `New site request: ${input.name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">${escapeHtml(input.name)} (${escapeHtml(input.kind)}) sent the invite form.</p>
    <p style="margin:0 0 24px 0; font-size:13px; color:#666;">Their answers are on the owner board. Approve it there, pick a template and copy the command.</p>
    <p style="margin:24px 0 0 0;"><a href="${escapeHtml(input.adminUrl)}" style="display:inline-block; padding:12px 24px; background:#1a1a1a; color:#fff; text-decoration:none; font-size:11px; letter-spacing:0.14em; text-transform:uppercase; font-weight:600;">Open the owner board</a></p>
    `,
    subject
  );
  const text = [`${input.name} (${input.kind}) sent the invite form.`, '', `Open the owner board: ${input.adminUrl}`].join('\n');
  return { subject, html, text: text + textFooter() };
}
