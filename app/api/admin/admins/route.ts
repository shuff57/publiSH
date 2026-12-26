import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { fail, ok, readJson } from '@/lib/admin-api';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';
import { adminsOverview, cleanEmail, createInvite, INVITE_TTL_SEC } from '@/lib/admin-invites';
import { sendAdminInvite } from '@/lib/email/send';

// Admin → Settings → Admins (lib/admin-invites.ts).
//   GET                    the admins (ids and emails) and the invites still waiting.
//   POST { email }         invites that address: a one-time link to set their own password goes to it by email.

export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  // Fails soft without migration 0104, like the Settings page (adminsOverview).
  const { admins, invites } = await adminsOverview(getD1());
  return ok({ admins, invites, you: Number(guard.session.user?.id ?? 0) });
}

export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  // Only from the admin's own address (lib/same-origin.ts isSessionOrigin).
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  // An invited admin signs in with a password: none while passwords are switched off (lib/auth/grace.ts).
  if (!passwordLoginAllowed()) return fail(PASSWORD_LOGIN_ENDED, 403);
  const limited = await limitByIp(req, 'adminInvite');
  if (limited) return limited;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const email = cleanEmail((json.body as { email?: unknown })?.email);
  if (!email) return fail('Enter an email address, like name@example.com.');
  const db = getD1();
  const made = await createInvite(db, email, String(guard.session.user?.email ?? ''));
  if (!made.ok) return fail('That address is an admin already.', 409);
  const sent = await sendAdminInvite(email, made.token, INVITE_TTL_SEC / 3600);
  if (!sent.success) return fail('The invite was made, but its email didn’t send. Try again in a minute.', 502);
  return ok({ invited: email });
}
