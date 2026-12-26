// The abandoned-cart reminder (lib/cart-reminders.ts): fixed words, built to the commercial rules whichever way it is
// classed. An honest subject, no offer, the site's postal address in the footer (the run sends nothing without one), why
// it came, and a one-click "Don't send me these". Everything in it comes from the database (piece and class names, the
// options as the shop names them), never from what a browser sent.
import { site } from '../../site';
import { button, EMAIL, escapeHtml, textFooter, wrapHtml, type EmailContent } from './_layout';
import type { ReminderLine } from '../../cart-reminders';

export type CartReminderInput =
  | { kind: 'cart'; lines: ReminderLine[]; url: string; stopUrl: string }
  | { kind: 'class'; className: string; url: string; stopUrl: string };

export function cartReminderEmail(input: CartReminderInput): EmailContent {
  const name = site().name;
  const isCart = input.kind === 'cart';
  const subject = isCart ? `You left these in your cart at ${name}` : `You didn’t finish booking ${input.className}`;
  const lead = isCart ? 'Your cart is still here if you’d like it:' : `Your booking for ${input.className} wasn’t finished. The places aren’t held, but some are still free:`;
  const items = isCart ? input.lines.map((l) => `${l.qty} × ${l.name}${l.label ? ` (${l.label})` : ''}`) : [];
  const cta = isCart ? 'Back to your cart' : 'Finish booking';
  const note = isCart ? 'Prices and what’s in stock are checked again when you open it.' : 'You choose the day and how many people again on the class page before paying.';
  const why = `You’re getting this because someone ticked “Email me a reminder if I don’t finish” at checkout on ${name} with this address. It’s the only reminder for that checkout.`;
  const stop = 'One click stops all of these:';

  const html = wrapHtml(
    `
    <h1 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-weight:400;font-size:26px;line-height:1.2;color:${EMAIL.ink};">${escapeHtml(subject)}</h1>
    <p style="margin:0 0 12px 0;">${escapeHtml(lead)}</p>
    ${items.length ? `<ul style="margin:0 0 20px 18px;padding:0;">${items.map((i) => `<li style="margin:0 0 4px 0;">${escapeHtml(i)}</li>`).join('')}</ul>` : ''}
    <p style="margin:0 0 22px 0;">${button(input.url, cta)}</p>
    <p style="margin:0 0 18px 0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(note)}</p>
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(why)}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(stop)} <a href="${escapeHtml(input.stopUrl)}" style="color:${EMAIL.muted};">Don't send me these</a>.</p>
    `,
    lead
  );
  const text = [subject, '', lead, ...items.map((i) => `- ${i}`), '', `${cta}: ${input.url}`, '', note, '', why, '', `${stop} Don't send me these: ${input.stopUrl}`, textFooter()].join('\n');
  return { subject, html, text };
}
