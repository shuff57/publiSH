// Per-IP rate limits for the public write endpoints. Fixed-window counters in D1 (table
// rate_limits, migration 0033): one atomic upsert per request. Counting in D1 keeps it
// testable and needs no extra Cloudflare binding. If the counter store itself errors we fail
// open (log and allow) so a database hiccup never locks customers out of login or checkout
// forms. The policies and their windows are in lib/rate-policies.ts; the daily purge removes rows once the longest
// window is over (lib/retention.ts).
import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import { RATE_POLICIES, type RatePolicy, type RatePolicyName } from './rate-policies';

export { RATE_POLICIES, type RatePolicy, type RatePolicyName };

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
 * Gives back one hit checkRateLimit allowed, for work that then failed on our side, so a try that did nothing doesn't
 * count. Only for the hit just allowed. Hits refused meanwhile are dropped with it: they counted for nothing either, and
 * would otherwise keep the place it frees taken. Never throws.
 */
export async function returnRateLimitHit(db: D1Database, policy: RatePolicyName, subject: string): Promise<void> {
  try {
    await db
      .prepare('UPDATE rate_limits SET count = MIN(count, ?) - 1 WHERE key = ? AND count > 0')
      .bind(RATE_POLICIES[policy].limit, `${policy}:${subject}`)
      .run();
  } catch (err) {
    console.error('[rate-limit] hit not given back', policy, err);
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
