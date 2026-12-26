import { canSendEmail } from './email/transport';
import { sendPaymentSetupRequest } from './email/send';
import { site } from './site';
import { goLiveProblems } from './go-live';
import { connectConfig, stripeConnectProblem, stripeConnectStatus } from './stripe-connect';

export async function launchPaymentProblems(): Promise<string[]> {
  const problems = goLiveProblems();
  if (problems.length) return problems;
  const connectProblem = stripeConnectProblem(await stripeConnectStatus());
  return connectProblem ? [connectProblem] : [];
}

export type PaymentRequestMode = 'manual' | 'direct' | 'sent';

// The site's own audit log survives a tab change or sign-in on another device.
// A provider accepting a request does not mean Stripe has been connected.
export async function paymentRequestMode(db: D1Database): Promise<PaymentRequestMode> {
  if (site().noShop || site().orderBy || connectConfig() || !canSendEmail()) return 'manual';
  const recent = await db.prepare(
    `SELECT 1 FROM email_log WHERE kind = 'payment_setup' AND success = 1 AND error IS NULL
     AND created_at >= datetime('now', '-7 days') LIMIT 1`
  ).first();
  return recent ? 'sent' : 'direct';
}

export async function requestPaymentSetup(db: D1Database) {
  // Only one request can be in flight across Settings and the page editor.
  const claim = await db.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ('payment-setup:site', unixepoch(), 1)
     ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start
     WHERE window_start < unixepoch() - 300 RETURNING window_start`
  ).first<{ window_start: number }>();
  if (!claim) return 'busy';
  try {
    const mode = await paymentRequestMode(db);
    if (mode !== 'direct') return mode;
    const result = await sendPaymentSetupRequest();
    return result.success ? 'sent' : 'failed';
  } finally {
    await db.prepare("DELETE FROM rate_limits WHERE key = 'payment-setup:site' AND window_start = ?")
      .bind(claim.window_start).run();
  }
}
