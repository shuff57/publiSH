// Gift card emails (lib/gift-cards.ts): the card itself (to the recipient, or the buyer when it's for themselves) and the
// buyer's receipt. Both are messages about the buyer's own purchase, on the site's order-email path. Everything the buyer
// typed (names, the note) is escaped in the HTML and kept out of the subject's line breaks.
//
// The card email carries the terms Regulation E asks for on the card itself (12 CFR 1005.20(c)(4), (e)(3)): the funds
// don't expire, there are no fees, and how to get a replacement; plus California's cash-out line (Civil Code 1749.5(b)(2)).
import { LEGAL } from '../../legal';
import { site } from '../../site';
import { button, EMAIL, escapeHtml, formatUSD, label, textFooter, wrapHtml } from './_layout';

export interface GiftMail {
  subject: string;
  html: string;
  text: string;
}

/** The terms on every bought card: no expiry, no fees, the cash-out line, and a free replacement. */
export function giftTerms(): string {
  return `No expiry. No fees. A balance under $15 can be paid out on request. Lost it? We'll replace it at no cost: email ${LEGAL.supportEmail}.`;
}

/** A promotional card's date, as printed on it (in capitals on the front: "DECEMBER 31, 2027"). */
export const promoDate = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * The front-of-card line a promotional card carries: California exempts a promotional gift certificate from Civil Code
 * 1749.5 (no expiry, under-$15 cash-out) only "if the expiration date appears in capital letters in at least 10-point
 * font on the front" (1749.5(e)(1)); Regulation E calls it promotional when it says so and shows the date (12 CFR
 * 1005.20(a)(4)(iii)). Printed at 14px (10pt is about 13.33px).
 */
export const promoFront = (ymd: string) => `PROMOTIONAL GIFT CARD. EXPIRES ${promoDate(ymd).toUpperCase()}.`;
export const PROMO_FONT_PX = 14;

/** The terms on a promotional card: given free, it expires, it has no cash value; no fees; a free replacement. */
export function promoTerms(ymd: string): string {
  return `A promotional gift card, given free: it can be used until ${promoDate(ymd)}, and it has no cash value (it can't be paid out). No fees. Lost it? We'll replace it at no cost: email ${LEGAL.supportEmail}.`;
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

export function giftCardEmail(input: {
  amountCents: number;
  code: string;
  toName: string;
  fromName: string | null;
  note: string | null;
  shopUrl: string;
  balanceUrl: string;
  /** A promotional card's last day (YYYY-MM-DD): printed on its front in capitals. */
  promoExpires?: string | null;
}): GiftMail {
  const name = site().name;
  const amount = formatUSD(input.amountCents / 100);
  const promo = input.promoExpires ?? null;
  const subject = oneLine(promo ? `A ${name} promotional gift card for you` : input.fromName ? `${input.fromName} sent you a ${name} gift card` : `Your ${name} gift card`).slice(0, 150);
  const hello = input.toName ? `Hi ${input.toName},` : 'Hello,';
  const lead = promo
    ? `Here is a ${amount} promotional gift card for ${name}, from us.`
    : input.fromName
      ? `${input.fromName} sent you a ${amount} gift card for ${name}.`
      : `Here is your ${amount} gift card for ${name}.`;
  const terms = promo ? promoTerms(promo) : giftTerms();
  const paras = (input.note ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  // The card itself, drawn to print: the site, the amount, the code, and (for a promotional card) its front line.
  const card = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;border:2px solid ${EMAIL.ink};border-radius:10px;">
      <tr><td style="padding:20px 22px;">
        <p style="margin:0 0 10px 0;font-family:${EMAIL.serif};font-size:20px;letter-spacing:0.12em;color:${EMAIL.ink};">${escapeHtml(name)} gift card</p>
        ${promo ? `<p style="margin:0 0 10px 0;font-size:${PROMO_FONT_PX}px;font-weight:700;letter-spacing:0.04em;color:${EMAIL.ink};">${escapeHtml(promoFront(promo))}</p>` : ''}
        <p style="margin:0 0 6px 0;font-size:24px;color:${EMAIL.ink};"><strong>${escapeHtml(amount)}</strong></p>
        ${label('Code')}
        <p style="margin:0;font-family:'Courier New',monospace;font-size:22px;letter-spacing:0.08em;color:${EMAIL.ink};"><strong>${escapeHtml(input.code)}</strong></p>
      </td></tr>
    </table>`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 12px 0;">${escapeHtml(hello)}</p>
    <p style="margin:0 0 18px 0;">${escapeHtml(lead)}</p>
    ${paras.length ? `${label(`A note from ${input.fromName ?? 'the sender'}`)}${paras.map((p) => `<p style="margin:0 0 12px 0;white-space:pre-wrap;">${escapeHtml(p)}</p>`).join('\n')}` : ''}
    ${card}
    <p style="margin:0 0 22px 0;">Enter the code at checkout on ${escapeHtml(name)}. You can use it over several orders until it runs out. To give it in person, print this email.</p>
    <p style="margin:0 0 22px 0;">${button(input.shopUrl, `Shop ${name}`)}</p>
    <p style="margin:0 0 6px 0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(terms)}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">Check what's left at <a href="${escapeHtml(input.balanceUrl)}" style="color:${EMAIL.muted};">${escapeHtml(input.balanceUrl.replace(/^https?:\/\//, ''))}</a>. Keep this email: the code is the card.</p>
    `,
    `${amount} gift card for ${name}`
  );
  const text = [
    hello,
    '',
    lead,
    '',
    ...(paras.length ? [`A note from ${input.fromName ?? 'the sender'}:`, ...paras.flatMap((p) => [p, '']), ''] : []),
    ...(promo ? [promoFront(promo), ''] : []),
    `Your gift card code: ${input.code}`,
    `Amount: ${amount}`,
    '',
    `Enter the code at checkout on ${name}: ${input.shopUrl}`,
    'You can use it over several orders until it runs out.',
    '',
    terms,
    `Check what's left: ${input.balanceUrl}`,
    'Keep this email: the code is the card.',
    textFooter(),
  ].join('\n');
  return { subject, html, text };
}

export function giftReceiptEmail(input: {
  amountCents: number;
  buyerName: string;
  delivery: 'recipient' | 'self';
  recipientName: string | null;
  recipientEmail: string | null;
  /** Site-local date it will go, or null when it went (or goes) now. */
  sendOn: string | null;
  manageUrl: string | null;
}): GiftMail {
  const name = site().name;
  const amount = formatUSD(input.amountCents / 100);
  const subject = `Your ${name} gift card order`;
  const when = input.sendOn ? new Date(`${input.sendOn}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null;
  const where =
    input.delivery === 'self'
      ? 'We have emailed the gift card to you.'
      : when
        ? `We'll email it to ${input.recipientName} (${input.recipientEmail}) on ${when}.`
        : `We have emailed it to ${input.recipientName} (${input.recipientEmail}).`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 12px 0;">${escapeHtml(`Thank you, ${input.buyerName}.`)}</p>
    <p style="margin:0 0 12px 0;">${escapeHtml(`Your ${amount} gift card for ${name} is paid.`)} ${escapeHtml(where)}</p>
    ${input.manageUrl ? `<p style="margin:0 0 22px 0;">Until it goes, you can change the date or who it's for, or send it now.</p><p style="margin:0 0 22px 0;">${button(input.manageUrl, 'Change or send now')}</p>` : ''}
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(giftTerms())}</p>
    `,
    `${amount} gift card, paid`
  );
  const text = [
    `Thank you, ${input.buyerName}.`,
    '',
    `Your ${amount} gift card for ${name} is paid. ${where}`,
    ...(input.manageUrl ? ['', `Until it goes, you can change the date or who it's for, or send it now: ${input.manageUrl}`] : []),
    '',
    giftTerms(),
    textFooter(),
  ].join('\n');
  return { subject: oneLine(subject), html, text };
}

export function giftLoadReceiptEmail(input: { amountCents: number; buyerName: string; last4: string; balanceCents: number }): GiftMail {
  const name = site().name;
  const amount = formatUSD(input.amountCents / 100);
  const balance = formatUSD(input.balanceCents / 100);
  const subject = `You added ${amount} to your ${name} gift card`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 12px 0;">${escapeHtml(`Thank you, ${input.buyerName}.`)}</p>
    <p style="margin:0 0 12px 0;">${escapeHtml(`You added ${amount} to the gift card ending ${input.last4}. Its balance is now ${balance}.`)}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(giftTerms())}</p>
    `,
    `${amount} added to your gift card`
  );
  const text = [`Thank you, ${input.buyerName}.`, '', `You added ${amount} to the gift card ending ${input.last4}. Its balance is now ${balance}.`, '', giftTerms(), textFooter()].join('\n');
  return { subject: oneLine(subject), html, text };
}

/**
 * To the buyer when their link (from the receipt) changed the card or sent it: if someone else has the link, the buyer
 * hears of it while the card can still be stopped (the shop replaces a card that went to the wrong place).
 */
export function giftChangedEmail(input: {
  amountCents: number;
  buyerName: string;
  recipientName: string | null;
  recipientEmail: string | null;
  /** Site-local date it will go, or null when it went now. */
  sendOn: string | null;
}): GiftMail {
  const name = site().name;
  const amount = formatUSD(input.amountCents / 100);
  const subject = `Your ${name} gift card was changed`;
  const when = input.sendOn ? new Date(`${input.sendOn}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null;
  const who = `${input.recipientName ?? 'them'} (${input.recipientEmail ?? 'no address'})`;
  const what = when ? `It will now be emailed to ${who} on ${when}.` : `It has been emailed to ${who}.`;
  const warn = `If you didn't make this change, reply to this email or contact ${name} straight away.`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 12px 0;">${escapeHtml(`Hello ${input.buyerName},`)}</p>
    <p style="margin:0 0 12px 0;">${escapeHtml(`The link in your receipt was used to change your ${amount} gift card. ${what}`)}</p>
    <p style="margin:0;">${escapeHtml(warn)}</p>
    `,
    `${amount} gift card changed`
  );
  const text = [`Hello ${input.buyerName},`, '', `The link in your receipt was used to change your ${amount} gift card. ${what}`, '', warn, textFooter()].join('\n');
  return { subject: oneLine(subject), html, text };
}
