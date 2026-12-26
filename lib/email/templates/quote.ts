// A quote (lib/quotes.ts) emailed to the person it is for: what it is for, the price, until when, and a Pay button. A
// message about their own request, from the site's order address. The description is the client's plain text: escaped in
// the HTML, and kept out of the subject (which never carries a line break).
import { site } from '../../site';
import { button, EMAIL, escapeHtml, formatUSD, textFooter, wrapHtml, type EmailContent } from './_layout';

export function quoteEmail(input: { description: string; amountCents: number; fulfillment: 'pickup' | 'ship'; expires: string; payUrl: string; taxOn: boolean }): EmailContent {
  const name = site().name;
  const subject = `Your quote from ${name}`.replace(/[\r\n]+/g, ' ');
  const price = formatUSD(input.amountCents / 100);
  const how = input.fulfillment === 'ship' ? 'Shipping is included; you give the address when you pay.' : 'For pickup.';
  const tax = input.taxOn ? ' Sales tax is added when you pay.' : '';
  const paras = input.description.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const html = wrapHtml(
    `
    <h1 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-weight:400;font-size:26px;line-height:1.2;color:${EMAIL.ink};">${escapeHtml(subject)}</h1>
    ${paras.map((p) => `<p style="margin:0 0 12px 0;white-space:pre-wrap;">${escapeHtml(p)}</p>`).join('\n')}
    <p style="margin:14px 0 6px 0;font-size:20px;color:${EMAIL.ink};"><strong>${escapeHtml(price)}</strong></p>
    <p style="margin:0 0 22px 0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(`${how}${tax} You can pay until ${input.expires}.`)}</p>
    <p style="margin:0 0 22px 0;">${button(input.payUrl, `Pay ${price}`)}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">Questions? Just reply to this email.</p>
    `,
    `${price}: ${paras[0]?.slice(0, 100) ?? ''}`
  );
  const text = [subject, '', ...paras.flatMap((p) => [p, '']), price, `${how}${tax} You can pay until ${input.expires}.`, '', `Pay ${price}: ${input.payUrl}`, '', 'Questions? Just reply to this email.', textFooter()].join('\n');
  return { subject, html, text };
}
