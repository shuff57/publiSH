import { bufferToHex } from '@/lib/auth/hex';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';

/** Counters store a hash, not the address, so the rate_limits table never holds login emails. */
async function hashSubject(value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bufferToHex(d);
}

/** Subjects for one sign-in attempt. ip is null when the client address is untrusted. */
async function subjects(request: Request | undefined, email: string) {
  const ip = request ? clientIp(request) : null;
  const h = await hashSubject(email);
  return { ip, pair: ip ? `${h}:${ip}` : null, email: h };
}

/**
 * Credential sign-in throttle. Three counters:
 *  - per IP (20 attempts / 15 min)
 *  - per email + IP (8 / 15 min): a lockout only affects the IP that is guessing, so
 *    spamming a victim's address from one machine cannot lock the victim out elsewhere
 *  - per email across all IPs (40 / 15 min): the backstop against a distributed guess
 * Each attempt RESERVES a slot with one atomic upsert (checkRateLimit) before the password is
 * checked, so concurrent guesses cannot all slip under the cap between a read and a later write.
 * A correct password refunds the slots (releaseLoginAttempt), so successful logins (and a busy
 * shared school/NAT address) do not use up the budget: only failures stay counted.
 * With no trusted client IP (cf-connecting-ip missing) only the per-email counter applies.
 * Kept out of config.ts so it can be tested without loading NextAuth.
 */
export async function reserveLoginAttempt(
  db: D1Database,
  request: Request | undefined,
  email: string,
  nowMs?: number
): Promise<boolean> {
  const s = await subjects(request, email);
  // Narrow (attacker-local) counters first, in order. A request blocked by one of them stops
  // there and never touches the all-IPs counter, so one machine hammering a victim's address
  // cannot burn the victim's shared budget. Each check is still one atomic upsert, so
  // concurrent guesses cannot exceed any cap.
  if (s.ip && !(await checkRateLimit(db, 'login', s.ip, nowMs)).allowed) return false;
  if (s.pair && !(await checkRateLimit(db, 'loginEmail', s.pair, nowMs)).allowed) return false;
  return (await checkRateLimit(db, 'loginEmailAny', s.email, nowMs)).allowed;
}

/** Refunds the slots taken by reserveLoginAttempt after a successful sign-in. */
export async function releaseLoginAttempt(
  db: D1Database,
  request: Request | undefined,
  email: string
): Promise<void> {
  const s = await subjects(request, email);
  const keys = [`loginEmailAny:${s.email}`];
  if (s.ip) keys.push(`login:${s.ip}`);
  if (s.pair) keys.push(`loginEmail:${s.pair}`);
  try {
    for (const key of keys) {
      await db.prepare('UPDATE rate_limits SET count = MAX(count - 1, 0) WHERE key = ?').bind(key).run();
    }
  } catch (err) {
    console.error('[rate-limit] could not refund login attempt', err);
  }
}
