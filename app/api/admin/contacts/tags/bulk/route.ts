import { getD1 } from '@/lib/db';
import { fail, ok } from '@/lib/admin-api';
import { listPeople } from '@/lib/contacts';
import { BULK_MAX, findOrCreateTag, getTag, tagMany } from '@/lib/contact-tags';
import { readFilter, tagIdOf, tagWrite } from '@/lib/contact-tags-api';

export const dynamic = 'force-dynamic';

// POST /api/admin/contacts/tags/bulk  body: { tagId } or { name }, and filter: { status | group | tag, q }: "Tag everyone
// shown". The people are worked out here again from the filter, exactly as the page lists them: never a list of
// addresses sent by the browser. More than BULK_MAX shown is refused (nothing tagged): narrow the list first.
export async function POST(req: Request) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  const db = getD1();
  const f = readFilter(w.body.filter);
  const people = await listPeople(db, { q: f.q, status: f.status, group: f.group, tag: f.tag });
  if (people.length === 0) return fail('Nobody is shown, so nobody was tagged.', 409);
  if (people.length > BULK_MAX) return fail(`That’s ${people.length} people. Tag at most ${BULK_MAX} at once: narrow the list with a filter or a search first.`, 409);
  let id = tagIdOf(w.body.tagId);
  if (id) {
    if (!(await getTag(db, id))) return fail('No such tag.', 404);
  } else {
    const r = await findOrCreateTag(db, w.body.name);
    if (!r.ok) return fail(r.error, r.status);
    id = r.id;
  }
  const added = await tagMany(db, id, people.map((p) => p.email));
  return ok({ tagId: id, shown: people.length, added });
}
