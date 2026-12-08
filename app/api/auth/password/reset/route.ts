import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { hashPassword } from '@/lib/auth/password';
import { consumePasswordResetToken } from '@/lib/auth/tokens';
import { limitByIp } from '@/lib/rate-limit';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';


type Body = { token?: unknown; password?: unknown };

export async function POST(req: Request) {
  // Ended by PASSWORD_LOGIN=off (lib/auth/grace.ts): sign in with LeftHandDev instead.
  if (!passwordLoginAllowed()) return NextResponse.json({ error: PASSWORD_LOGIN_ENDED }, { status: 403 });

  const limited = await limitByIp(req, 'passwordReset', 'plain');
  if (limited) return limited;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const token = typeof body.token === 'string' ? body.token : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!token) return NextResponse.json({ error: 'Token required' }, { status: 400 });
  if (!password || password.length < 8) {
    return NextResponse.json(
      { error: 'Password must be at least 8 characters' },
      { status: 400 }
    );
  }
  // Cap length so a giant payload can't pin the Worker CPU on PBKDF2 (100k iters).
  if (password.length > 128) {
    return NextResponse.json(
      { error: 'Password must be at most 128 characters' },
      { status: 400 }
    );
  }

  const email = await consumePasswordResetToken(token);
  if (!email) {
    return NextResponse.json({ error: 'Invalid or expired token' }, { status: 400 });
  }

  const db = getD1();
  const { hash, salt } = await hashPassword(password);
  // password_changed_at bump invalidates JWTs issued before this moment;
  // see lib/auth/config.ts jwt() callback.
  //
  // IMPORTANT: write this column ONLY via SQLite CURRENT_TIMESTAMP. The jwt
  // callback compares it lexicographically against the token's snapshot,
  // and both sides must be in identical format ('YYYY-MM-DD HH:MM:SS').
  // Writing JS new Date().toISOString() here would silently break the
  // comparison (T-separator + milliseconds + Z sort differently).
  //
  // Completing an emailed reset proves inbox control, so mark the email
  // verified (a later Google link then keeps this password).
  await db
    .prepare(
      `UPDATE customers
       SET password_hash = ?, salt = ?, password_changed_at = CURRENT_TIMESTAMP,
           email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP)
       WHERE email = ?`
    )
    .bind(hash, salt, email)
    .run();

  return NextResponse.json({ success: true });
}
