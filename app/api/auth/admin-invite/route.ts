import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';
import { acceptInvite, inviteFor, PASSWORD_MAX, PASSWORD_MIN } from '@/lib/admin-invites';

// An invited admin's one-time link (app/login/invite, lib/admin-invites.ts). Nobody is signed in yet: the token is the
// proof, throttled per visitor. Never logs the token or the password.
//   POST { token }             → { ok, email } while the invite can be used, else 404 (for the page to show whose it is).
//   POST { token, password }   → makes the admin; then they sign in at /login.
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return json({ ok: false, error: 'Forbidden' }, 403);
  if (!passwordLoginAllowed()) return json({ ok: false, error: PASSWORD_LOGIN_ENDED }, 403);
  const limited = await limitByIp(req, 'adminInviteAccept');
  if (limited) return limited;
  let body: { token?: unknown; password?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return json({ ok: false, error: 'Invalid request' }, 400);
  }
  const token = typeof body?.token === 'string' ? body.token : '';
  const db = getD1();
  if (body?.password === undefined) {
    const invite = await inviteFor(db, token);
    return invite ? json({ ok: true, email: invite.email }) : json({ ok: false, error: 'This invite link has expired or was already used. Ask for a new one.' }, 404);
  }
  const res = await acceptInvite(db, token, typeof body.password === 'string' ? body.password : '');
  if (res.ok) return json({ ok: true, email: res.email });
  const error = {
    short: `The password needs at least ${PASSWORD_MIN} characters.`,
    long: `Passwords can be at most ${PASSWORD_MAX} characters.`,
    invalid: 'This invite link has expired or was already used. Ask for a new one.',
    already_admin: 'That address is an admin already. Sign in instead.',
    failed: 'That didn’t go through. Try the link again in a minute.',
  }[res.error];
  return json({ ok: false, error }, res.error === 'invalid' ? 404 : 400);
}
