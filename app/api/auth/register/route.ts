import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { hashPassword } from '@/lib/auth/password';
import { sendWelcome } from '@/lib/email/send';
import { limitByIp } from '@/lib/rate-limit';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';


type Body = { name?: unknown; email?: unknown; password?: unknown };

export async function POST(req: Request) {
  // Ended by PASSWORD_LOGIN=off (lib/auth/grace.ts): sign in with LeftHandDev instead.
  if (!passwordLoginAllowed()) return NextResponse.json({ error: PASSWORD_LOGIN_ENDED }, { status: 403 });

  const limited = await limitByIp(req, 'register', 'plain');
  if (limited) return limited;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!name || name.length > 120) {
    return NextResponse.json({ error: 'Name required' }, { status: 400 });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Valid email required' }, { status: 400 });
  }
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

  const db = getD1();
  const existing = await db
    .prepare('SELECT id FROM customers WHERE email = ?')
    .bind(email)
    .first<{ id: number }>();

  // Any existing row (passworded OR guest) is rejected. Letting register
  // overwrite a guest row would be account takeover — an attacker who knows
  // a past-guest customer's email could set a password they control and sign
  // in as that customer. Guests must claim via the password-reset / claim
  // token flow, which proves email control.
  if (existing) {
    return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
  }

  const { hash, salt } = await hashPassword(password);

  await db
    .prepare(
      'INSERT INTO customers (name, email, password_hash, salt) VALUES (?, ?, ?, ?)'
    )
    .bind(name, email, hash, salt)
    .run();

  await sendWelcome({ name, email });

  return NextResponse.json({ success: true });
}
