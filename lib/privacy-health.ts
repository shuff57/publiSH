// Deploy guard for the data-request form (migrations 0035 and 0037). Without them
// /admin/privacy-requests errors (it selects `source`), /privacy/request answers 500 and the daily
// purge only logs the failure. GET /api/health/privacy-requests returns 503 in that state; point an
// uptime monitor at it and check it right after every deploy.

export async function privacyRequestsHealthy(db: D1Database): Promise<boolean> {
  try {
    await db.prepare('SELECT id, email, request_type, details, token_hash, created_at FROM privacy_request_confirmations LIMIT 1').first();
    await db.prepare('SELECT id, email, request_type, received_at, status, source FROM privacy_requests LIMIT 1').first();
    return true;
  } catch (err) {
    console.error('[privacy-health] data-request tables missing or outdated: apply migrations 0035 and 0037', err);
    return false;
  }
}
