// The two emails behind "Email me when it's back" (lib/stock-notifications.ts).
import { wrapHtml, escapeHtml, type EmailContent, textFooter, EMAIL, button } from './_layout';
import { site } from '../../site';

const name = (piece: string) => `<p style="margin:0 0 24px 0;font-family:${EMAIL.serif};font-size:22px;line-height:1.3;">${escapeHtml(piece)}</p>`;
const note = (text: string) => `<p style="margin:0 0 24px 0;font-size:13px;color:${EMAIL.muted};">${text}</p>`;

/** Sent once when someone asks for the alert; nothing else is sent until they confirm. */
export function backInStockConfirm({ pieceName, confirmUrl, ttlDays }: { pieceName: string; confirmUrl: string; ttlDays: number }): EmailContent {
  const subject = `Confirm your restock alert for ${pieceName} — ${site().name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0;">Someone asked us to email this address when this piece is back in stock.</p>
    ${name(pieceName)}
    ${note(`If that was you, confirm below and we will send one email when it is restocked. The link expires in ${ttlDays} days. If it was not you, ignore this message.`)}
    <p style="margin:0;">${button(confirmUrl, 'Confirm alert')}</p>`,
    `Confirm your restock alert for ${pieceName}`
  );
  const text = [
    `Someone asked us to email this address when ${pieceName} is back in stock.`,
    ``,
    `If that was you, confirm here and we will send one email when it is restocked. The link expires in ${ttlDays} days:`,
    confirmUrl,
    ``,
    `If it was not you, ignore this message.`,
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}

export function backInStock({ pieceName, pieceUrl }: { pieceName: string; pieceUrl: string }): EmailContent {
  const why = 'You are getting this one email because you asked for a restock alert for this piece and confirmed it. We will not email you about it again.';
  const subject = `Back in stock: ${pieceName} — ${site().name}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0;">Good news: a piece you wanted is back.</p>
    ${name(pieceName)}
    ${note('It can go fast.')}
    <p style="margin:0 0 24px 0;">${button(pieceUrl, 'Shop now')}</p>
    ${note(why)}`,
    `${pieceName} is back in stock`
  );
  const text = [`Back in stock: ${pieceName}`, ``, `It can go fast.`, ``, `Shop now: ${pieceUrl}`, ``, why].join('\n');
  return { subject, html, text: text + textFooter() };
}
