import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok } from '@/lib/admin-api';
import { deleteNote } from '@/lib/contacts';

type Ctx = { params: Promise<{ id: string }> };

// DELETE /api/admin/contacts/notes/[id]: removes one private note.
export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  if (!(await deleteNote(getD1(), id))) return fail('Not found', 404);
  return ok({ id });
}
