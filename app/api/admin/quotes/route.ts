import { getD1 } from '@/lib/db';
import { fail, ok } from '@/lib/admin-api';
import { getPerson, normEmail } from '@/lib/contacts';
import { tagWrite } from '@/lib/contact-tags-api';
import { checkQuote, createQuote, quoteLink } from '@/lib/quotes';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// POST /api/admin/quotes  body: { email, description, amountCents, fulfillment: 'pickup'|'ship', days? }: a quote for a
// person already in Contacts (lib/quotes.ts). Answers with its link, to copy or send. An admin from the sign-in address,
// with a small body (lib/contact-tags-api.ts tagWrite: the same gate the Contacts writes use).
export async function POST(req: Request) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  if (site().noShop) return fail('This site doesn’t take payments, so it can’t send quotes.', 404);
  const db = getD1();
  const person = await getPerson(db, normEmail(String(w.body.email ?? '')));
  if (!person) return fail('That person is not in Contacts.', 404);
  const q = checkQuote(w.body);
  if (!q.ok) return fail(q.error);
  const id = await createQuote(db, { email: person.person.email, name: person.person.name }, q.value);
  const link = await quoteLink(id);
  if (!id || !link) return fail('The quote couldn’t be made just now. Please ask us to look.', 503);
  return ok({ id, link });
}
