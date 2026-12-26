import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { fail, ok, readJson } from '@/lib/admin-api';
import { cancelInvite, cleanEmail } from '@/lib/admin-invites';

/** DELETE { email }: cancels that address's waiting invite (lib/admin-invites.ts); its link stops working. */
export async function DELETE(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const email = cleanEmail((json.body as { email?: unknown })?.email);
  if (!email) return fail('Enter an email address, like name@example.com.');
  return (await cancelInvite(getD1(), email)) ? ok({ cancelled: email }) : fail('No waiting invite for that address.', 404);
}
