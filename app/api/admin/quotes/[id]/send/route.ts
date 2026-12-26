import { getD1 } from '@/lib/db';
import { fail, idParam, ok } from '@/lib/admin-api';
import { tagWrite } from '@/lib/contact-tags-api';
import { claimQuoteSend, getQuote, MAX_SENDS, quoteLink, releaseQuoteSend } from '@/lib/quotes';
import { quoteEmail } from '@/lib/email/templates/quote';
import { sendQuoteEmail, publicUrl } from '@/lib/email/send';
import { getTaxSettings } from '@/lib/tax';
import { fromSql } from '@/lib/zoned-time';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// POST /api/admin/quotes/<id>/send: emails an open quote to the person it is for (its own address only, never one typed
// here), at most MAX_SENDS times, on the site's order-email path.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  if (site().noShop) return fail('No such quote.', 404);
  const id = await idParam(params);
  const db = getD1();
  const q = id ? await getQuote(db, id) : null;
  if (!q) return fail('No such quote.', 404);
  const link = await quoteLink(q.id);
  if (!link) return fail('The quote can’t be sent just now. Please ask us to look.', 503);
  if (!(await claimQuoteSend(db, q.id))) return fail(`Only an open quote can be sent, at most ${MAX_SENDS} times. Copy the link instead.`, 409);
  const expires = fromSql(q.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const content = quoteEmail({ description: q.description, amountCents: q.amountCents, fulfillment: q.fulfillment, expires, payUrl: `${publicUrl().replace(/\/+$/, '')}/quote/${link}`, taxOn: (await getTaxSettings(db)).enabled });
  const r = await sendQuoteEmail({ to: q.email, ...content });
  if (r.success) return ok({ sent: true, left: MAX_SENDS - q.sends - 1 });
  // Not sent: the send it took is given back.
  await releaseQuoteSend(db, q.id).catch(() => {});
  return fail('The email didn’t go. Try again later, or copy the link.', 502);
}
