import { getD1 } from '@/lib/db';
import { fail, idParam, ok } from '@/lib/admin-api';
import { deleteTag, renameTag } from '@/lib/contact-tags';
import { tagWrite } from '@/lib/contact-tags-api';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/admin/contacts/tags/<id>  body: { name }: renames a tag (a campaign for it follows: the id stays).
export async function PATCH(req: Request, { params }: Ctx) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  const id = await idParam(params);
  if (!id) return fail('No such tag.', 404);
  const r = await renameTag(getD1(), id, w.body.name);
  return r.ok ? ok({ id: r.id }) : fail(r.error, r.status);
}

// DELETE /api/admin/contacts/tags/<id>: deletes a tag and everyone's copy of it; a scheduled email for it goes back to a
// draft (lib/contact-tags.ts deleteTag), never to the whole list.
export async function DELETE(req: Request, { params }: Ctx) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  const id = await idParam(params);
  if (!id || !(await deleteTag(getD1(), id))) return fail('No such tag.', 404);
  return ok({ deleted: true });
}
