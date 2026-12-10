// Per-IP rate limits for the public write endpoints. Fixed-window counters in D1 (table
// rate_limits, migration 0033): one atomic upsert per request. Counting in D1 keeps it
// testable and needs no extra Cloudflare binding. If the counter store itself errors we fail
// open (log and allow) so a database hiccup never locks customers out of login or checkout
// forms. Windows are short on purpose; the daily purge removes rows once their window is over (lib/retention.ts).
import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { rateLimitedMessage } from '@/lib/rate-limit-message';

export interface RatePolicy {
  /** Requests allowed per window, per client. */
  limit: number;
  /** Window length in seconds. */
  windowSec: number;
}

export const RATE_POLICIES = {
  login: { limit: 20, windowSec: 15 * 60 },
  // login counters count FAILED attempts only (see lib/auth/login-limit.ts)
  loginEmail: { limit: 8, windowSec: 15 * 60 },
  loginEmailAny: { limit: 40, windowSec: 15 * 60 },
  register: { limit: 5, windowSec: 60 * 60 },
  passwordRequest: { limit: 10, windowSec: 60 * 60 },
  passwordReset: { limit: 10, windowSec: 60 * 60 },
  contact: { limit: 10, windowSec: 60 * 60 },
  notify: { limit: 10, windowSec: 60 * 60 },
  notifyConfirm: { limit: 20, windowSec: 60 * 60 },
  privacyRequest: { limit: 5, windowSec: 60 * 60 },
  privacyConfirm: { limit: 20, windowSec: 60 * 60 },
  newsletter: { limit: 5, windowSec: 60 * 60 },
  newsletterLink: { limit: 20, windowSec: 60 * 60 },
  booking: { limit: 10, windowSec: 60 * 60 },
  bookingLink: { limit: 30, windowSec: 60 * 60 },
  reviewReport: { limit: 20, windowSec: 60 * 60 },
  checkout: { limit: 20, windowSec: 60 * 60 },
  // Sales tax previews while the buyer fills in their address at checkout.
  taxQuote: { limit: 60, windowSec: 60 * 60 },
  // Discount codes typed at checkout: enough for typos, too few to guess codes.
  discountCode: { limit: 20, windowSec: 60 * 60 },
  reviewCreate: { limit: 10, windowSec: 60 * 60 },
  reviewReply: { limit: 20, windowSec: 60 * 60 },
  reviewVote: { limit: 60, windowSec: 60 * 60 },
  accountDelete: { limit: 5, windowSec: 60 * 60 },
  // Admin "change your password" (Settings): limits guesses at the current password.
  adminPassword: { limit: 10, windowSec: 60 * 60 },
  // every NextAuth POST (sign-out, provider start, callbacks) except the credentials guesses, which loginAllowed covers
  authRoutes: { limit: 120, windowSec: 60 * 60 },
  // Ask AI in publiSH's public editor sandbox (decided 2026-12-05): 3 a day per visitor, 300 a day in all.
  sandboxAi: { limit: 3, windowSec: 24 * 60 * 60 },
  sandboxAiAll: { limit: 300, windowSec: 24 * 60 * 60 },
  // publiSH's one login page (app/api/publish/login): every attempt counts, per visitor.
  publishLogin: { limit: 10, windowSec: 15 * 60 },
  // publiSH's invite-only intake (app/api/publish/join): every call counts, the link check and the submit.
  join: { limit: 20, windowSec: 60 * 60 },
} as const satisfies Record<string, RatePolicy>;

export type RatePolicyName = keyof typeof RATE_POLICIES;

/**
 * The client IP, or null when it cannot be trusted. In production only cf-connecting-ip counts:
 * Cloudflare always sets it and overwrites any client-sent value, whereas x-forwarded-for is
 * client-spoofable. Outside production (local dev, tests) x-forwarded-for is accepted so the
 * limiter can be exercised. null means "no identifiable client": callers skip the per-IP limit
 * rather than lumping every such request into one shared bucket.
 */
export function clientIp(req: Request): string | null {
  const cf = req.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  if (process.env.NODE_ENV !== 'production') {
    const xff = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    if (xff) return xff;
  }
  return null;
}

export interface RateResult {
  allowed: boolean;
  retryAfterSec: number;
}

/**
 * Counts one hit for (policy, subject) and reports whether it is within the limit.
 * Hits over the limit are still counted but never extend the window.
 */
export async function checkRateLimit(
  db: D1Database,
  policy: RatePolicyName,
  subject: string,
  nowMs: number = Date.now()
): Promise<RateResult> {
  const { limit, windowSec } = RATE_POLICIES[policy];
  const now = Math.floor(nowMs / 1000);
  const key = `${policy}:${subject}`;
  try {
    const row = await db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
           window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END
         RETURNING count, window_start`
      )
      .bind(key, now, now - windowSec, now - windowSec, now)
      .first<{ count: number; window_start: number }>();
    if (!row) return { allowed: true, retryAfterSec: 0 };
    if (row.count <= limit) return { allowed: true, retryAfterSec: 0 };
    return {
      allowed: false,
      retryAfterSec: Math.max(1, row.window_start + windowSec - now),
    };
  } catch (err) {
    console.error('[rate-limit] counter failed, allowing request', policy, err);
    return { allowed: true, retryAfterSec: 0 };
  }
}

/**
 * Read-only check: is (policy, subject) already at its limit in the current window? Used by
 * the login throttle, which only counts failures. Fails open like checkRateLimit.
 */
export async function isRateLimited(
  db: D1Database,
  policy: RatePolicyName,
  subject: string,
  nowMs: number = Date.now()
): Promise<RateResult> {
  const { limit, windowSec } = RATE_POLICIES[policy];
  const now = Math.floor(nowMs / 1000);
  try {
    const row = await db
      .prepare('SELECT count, window_start FROM rate_limits WHERE key = ?')
      .bind(`${policy}:${subject}`)
      .first<{ count: number; window_start: number }>();
    if (!row || row.window_start <= now - windowSec || row.count < limit) {
      return { allowed: true, retryAfterSec: 0 };
    }
    return { allowed: false, retryAfterSec: Math.max(1, row.window_start + windowSec - now) };
  } catch (err) {
    console.error('[rate-limit] counter read failed, allowing request', policy, err);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export function tooManyRequests(retryAfterSec: number, shape: 'api' | 'plain' = 'api'): Response {
  // Same text the client helper shows, so every form that echoes `error` tells the user how long to wait.
  const error = rateLimitedMessage(String(retryAfterSec));
  return NextResponse.json(shape === 'api' ? { success: false, error } : { error }, {
    status: 429,
    headers: { 'Retry-After': String(retryAfterSec) },
  });
}

/**
 * Route guard: returns a 429 response when the caller's IP is over the policy, otherwise null.
 * Use `shape: 'plain'` for the auth routes, whose clients read `{ error }`.
 */
export async function limitByIp(
  req: Request,
  policy: RatePolicyName,
  shape: 'api' | 'plain' = 'api'
): Promise<Response | null> {
  const ip = clientIp(req);
  if (!ip) return null; // no trustworthy client address: do not share one bucket across everyone
  const r = await checkRateLimit(getD1(), policy, ip);
  return r.allowed ? null : tooManyRequests(r.retryAfterSec, shape);
}

/** True when the counter table exists and can be read and written. */
export async function rateLimitStoreHealthy(db: D1Database): Promise<boolean> {
  try {
    await db.prepare('SELECT 1 FROM rate_limits LIMIT 1').first();
    return true;
  } catch (err) {
    console.error('[rate-limit] health check failed: counter store unavailable, limits are OFF', err);
    return false;
  }
}
