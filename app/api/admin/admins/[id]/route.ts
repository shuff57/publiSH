import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { fail, ok } from '@/lib/admin-api';
import { removeAdmin } from '@/lib/admin-invites';

type RouteContext = { params: Promise<{ id: string }> };

/** DELETE: removes an admin (lib/admin-invites.ts): never yourself, never the last one. Their session ends on its next request. */
export async function DELETE(req: Request, { params }: RouteContext) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return fail('Not found', 404);
  const self = Number(guard.session.user?.id ?? 0);
  const res = await removeAdmin(getD1(), id, Number.isInteger(self) ? self : 0);
  if (res.ok) return ok({ removed: id });
  if (res.error === 'self') return fail('You can’t remove yourself.', 409);
  if (res.error === 'last') return fail('A site always keeps at least one admin.', 409);
  return fail('Not found', 404);
}
