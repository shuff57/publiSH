import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import {
  createPasswordResetToken,
  resetRequestCountLastHour,
  resetRequestCountByIpLastHour,
  PASSWORD_RESET_EXPIRY_MINUTES,
  PASSWORD_RESET_RATE_LIMIT,
  PASSWORD_RESET_IP_RATE_LIMIT,
} from '@/lib/auth/tokens';
import { sendPasswordReset } from '@/lib/email/send';
import { limitByIp } from '@/lib/rate-limit';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';


type Body = { email?: unknown };

// Always return success to avoid leaking account existence. Built fresh per
// call — a module-scoped Response would have its body stream consumed once
// on Workers and crash subsequent concurrent invocations.
const ok = () => NextResponse.json({ success: true });

function clientIp(req: Request): string {
  // Cloudflare populates cf-connecting-ip; x-forwarded-for is a fallback.
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    ''
  );
}

export async function POST(req: Request) {
  // Ended by PASSWORD_LOGIN=off (lib/auth/grace.ts): sign in with LeftHandDev instead.
  if (!passwordLoginAllowed()) return NextResponse.json({ error: PASSWORD_LOGIN_ENDED }, { status: 403 });

  const limited = await limitByIp(req, 'passwordRequest', 'plain');
  if (limited) return limited;

  const ip = clientIp(req);

  // Per-IP rate limit runs before any DB work on the email path so we cap
  // attacker amplification regardless of which addresses they enumerate.
  if (ip) {
    const ipAttempts = await resetRequestCountByIpLastHour(ip);
    if (ipAttempts >= PASSWORD_RESET_IP_RATE_LIMIT) return ok();
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return ok();
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ok();

  const db = getD1();
  const customer = await db
    .prepare('SELECT id FROM customers WHERE email = ?')
    .bind(email)
    .first<{ id: number }>();
  if (!customer) return ok();

  const attempts = await resetRequestCountLastHour(email);
  if (attempts >= PASSWORD_RESET_RATE_LIMIT) return ok();

  const token = await createPasswordResetToken(email, ip || null);
  const sendResult = await sendPasswordReset(email, token, PASSWORD_RESET_EXPIRY_MINUTES);
  if (!sendResult.success) {
    // Don't change the user-facing response (we still mustn't leak whether
    // an account exists), but surface to operator logs so a broken Resend
    // key doesn't silently swallow every reset attempt.
    console.error('[password-reset] send failed', sendResult.error);
  }

  return ok();
}
