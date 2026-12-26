import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { isSessionOrigin } from '@/lib/same-origin';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { limitByIp } from '@/lib/rate-limit';
import { fail, ok, readJson } from '@/lib/admin-api';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';

const MIN = 10;
const MAX = 128;

/**
 * PUT /api/admin/password  body: { current, next }
 * The signed-in admin changes their own password (admins have no "forgot password" flow, so a
 * temporary password handed to a new admin is replaced here). Wrong current passwords are
 * rate-limited per IP.
 */
export async function PUT(req: Request) {
  // Ended by PASSWORD_LOGIN=off (lib/auth/grace.ts), before anything else: no password to change.
  if (!passwordLoginAllowed()) return fail(PASSWORD_LOGIN_ENDED, 403);
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  const limited = await limitByIp(req, 'adminPassword');
  if (limited) return limited;

  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = json.body as { current?: unknown; next?: unknown };
  const current = typeof body?.current === 'string' ? body.current : '';
  const next = typeof body?.next === 'string' ? body.next : '';
  if (!current) return fail('Enter your current password.');
  if (next.length < MIN) return fail(`The new password needs at least ${MIN} characters.`);
  if (next.length > MAX || current.length > MAX) return fail(`Passwords can be at most ${MAX} characters.`);
  if (next === current) return fail('The new password must be different.');

  const email = String(guard.session.user?.email ?? '').toLowerCase();
  const db = getD1();
  const admin = await db
    .prepare('SELECT id, password_hash, salt FROM admin_users WHERE lower(email) = ?')
    .bind(email)
    .first<{ id: number; password_hash: string; salt: string }>();
  if (!admin) return fail('This account cannot change its password here.', 404);
  if (!(await verifyPassword(current, admin.password_hash, admin.salt))) {
    return fail('Your current password is not right.', 403);
  }
  const { hash, salt } = await hashPassword(next);
  await db.prepare('UPDATE admin_users SET password_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, admin.id).run();
  return ok({ changed: true });
}
