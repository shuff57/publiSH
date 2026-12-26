// The owner's answer to someone who wrote through the site (lib/contact-replies.ts): their words and nothing sold with
// them, then the message it answers, as a mail app does.
import { site } from '../../site';
import { EMAIL, escapeHtml, textFooter, wrapHtml, type EmailContent } from './_layout';

export function contactReplyEmail(input: { body: string; theirs: { text: string; on: string } | null }): EmailContent {
  const name = site().name;
  const subject = (input.theirs ? `Your message to ${name}` : `A message from ${name}`).replace(/[\r\n]+/g, ' ');
  const theirs = input.theirs && { on: input.theirs.on, text: input.theirs.text.length > 1500 ? `${input.theirs.text.slice(0, 1500)}…` : input.theirs.text };
  const html = wrapHtml(
    `
    <p style="margin:0 0 22px 0;white-space:pre-wrap;">${escapeHtml(input.body)}</p>
    <p style="margin:0 0 22px 0;">${escapeHtml(name)}</p>
    ${theirs ? `<div style="margin:0;padding:12px 0 0 0;border-top:1px solid ${EMAIL.line};color:${EMAIL.muted};font-size:13px;"><p style="margin:0 0 6px 0;">You wrote on ${escapeHtml(theirs.on)}:</p><p style="margin:0;white-space:pre-wrap;">${escapeHtml(theirs.text)}</p></div>` : ''}
    `,
    input.body.replace(/\s+/g, ' ').slice(0, 110)
  );
  const text = [input.body, '', name, ...(theirs ? ['', `You wrote on ${theirs.on}:`, ...theirs.text.split('\n').map((l) => `> ${l}`)] : []), textFooter()].join('\n');
  return { subject, html, text };
}
