import { getD1 } from '@/lib/db';
import { fail, ok } from '@/lib/admin-api';
import { getPerson, normEmail } from '@/lib/contacts';
import { addTag, findOrCreateTag, getTag, removeTag } from '@/lib/contact-tags';
import { tagIdOf, tagWrite } from '@/lib/contact-tags-api';

export const dynamic = 'force-dynamic';

// POST /api/admin/contacts/tags/people  body: { email, tagId } or { email, name }: tags one person already in Contacts
// (a new name makes the tag).
export async function POST(req: Request) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  const db = getD1();
  const person = await getPerson(db, normEmail(String(w.body.email ?? '')));
  if (!person) return fail('That person is not in Contacts.', 404);
  let id = tagIdOf(w.body.tagId);
  if (id) {
    if (!(await getTag(db, id))) return fail('No such tag.', 404);
  } else {
    const r = await findOrCreateTag(db, w.body.name);
    if (!r.ok) return fail(r.error, r.status);
    id = r.id;
  }
  await addTag(db, person.person.email, id);
  return ok({ tagId: id });
}

// DELETE /api/admin/contacts/tags/people  body: { email, tagId }: takes a tag off one person.
export async function DELETE(req: Request) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  const id = tagIdOf(w.body.tagId);
  const email = normEmail(String(w.body.email ?? ''));
  if (!id || !email || !(await removeTag(getD1(), email, id))) return fail('They don’t have that tag.', 404);
  return ok({ removed: true });
}
