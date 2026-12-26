import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { sellsOrSold } from '@/lib/site';
import { changeUnsent, checkChange, deliverCard, getPurchase, giftCardsScheduled, readManageToken, GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';
import { giftChangedEmail } from '@/lib/email/templates/gift-card';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// POST /api/gift-cards/manage/<token>  body: { sendNow: true } or { recipientName, recipientEmail, note?, sendOn? }: the
// buyer's link from their receipt, for a card not sent yet: send it now, or change who it's for, the note or the date.
// The link stops working once the card is sent. Every change is emailed to the buyer, so a link that reached someone
// else can't quietly send the card elsewhere.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!GIFT_CARDS_SELLABLE || !sellsOrSold()) return answer(404, { success: false, error: 'Not found' });
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'giftManage');
  if (limited) return limited;
  const big = bodyTooBig(req, 4096);
  if (big) return big;
  const id = await readManageToken((await params).token);
  const db = getD1();
  const p = id ? await getPurchase(db, id) : null;
  if (!p || p.status !== 'paid' || !p.card_id) return answer(404, { success: false, error: 'This link is not valid.' });
  const cardId = p.card_id;
  const delivered = await db.prepare('SELECT delivered_at FROM gift_cards WHERE id = ?').bind(cardId).first<{ delivered_at: string | null }>();
  if (delivered?.delivered_at) return answer(410, { success: false, error: 'The gift card has been sent, so this link no longer works.' });
  /** The buyer hears of every change (as it stands after it). */
  const tellBuyer = async (sentNow: boolean) => {
    const now = await getPurchase(db, p.id);
    if (!now) return;
    await sendGiftMail(
      p.buyer_email,
      giftChangedEmail({ amountCents: now.amount_cents, buyerName: now.buyer_name, recipientName: now.recipient_name, recipientEmail: now.recipient_email, sendOn: sentNow ? null : now.send_on }),
      'gift_card_changed'
    ).catch(() => false);
  };
  let body: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(await req.text());
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) body = raw;
  } catch {}
  const base = giftBase();
  if (!base) return answer(503, { success: false, error: 'This can’t be changed right now. Please contact us.' });
  if (body.sendNow === true) {
    const r = await deliverCard(db, cardId, sendGiftMail, { base });
    if (r === 'sent') {
      await tellBuyer(true);
      return answer(200, { success: true, data: { sent: true } });
    }
    return answer(409, { success: false, error: r === 'busy' ? 'It has already gone, or is going now.' : 'It didn’t go. Please try again in a minute, or contact us.' });
  }
  const c = checkChange(body, { scheduled: giftCardsScheduled() });
  if (!c.ok) return answer(400, { success: false, error: c.error });
  if (!(await changeUnsent(db, p.id, c.value))) return answer(409, { success: false, error: 'It has already gone, so it can’t be changed.' });
  // Changed to today: it goes now.
  if (!c.value.sendOn) await deliverCard(db, cardId, sendGiftMail, { base });
  await tellBuyer(!c.value.sendOn);
  return answer(200, { success: true, data: { changed: true } });
}
