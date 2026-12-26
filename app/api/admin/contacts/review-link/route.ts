import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { getPerson, normEmail } from '@/lib/contacts';
import { sendReviewLink } from '@/lib/review-links';
import { sendEmail } from '@/lib/email/transport';
import { publicUrl } from '@/lib/email/send';

// POST /api/admin/contacts/review-link  body: { email }: Admin → Contacts "Send a review link". One email
// with the site's Google review link, the same for everyone, at most once a month per person
// (lib/review-links.ts). Only to someone already in Contacts, and never to someone who said "Don't ask me again".
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const db = getD1();
  const person = await getPerson(db, normEmail(String((json.body as { email?: unknown } | null)?.email ?? '')));
  if (!person) return fail('That person is not in Contacts.', 404);
  const r = await sendReviewLink(
    db,
    async (c) => (await sendEmail({ kind: 'review_link', to: person.person.email, subject: c.subject, text: c.text, html: c.html })).error,
    person.person.email,
    person.person.name,
    publicUrl()
  );
  return r.ok ? ok({ sent: true }) : fail(r.error, r.status);
}
