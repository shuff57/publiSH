// Daily owner digest (REMEDIATION_PLAN Step 1M/M2). Several promises on /shipping, /returns and
// /privacy are kept by a person, so this emails the owner whatever is due or overdue: orders that
// need a delay notice and data requests close to their 45-day limit.
// It runs from the Worker's scheduled() handler (custom-worker.js) after the retention purge.
// Runs in the Worker with no Next.js context, so: relative imports only, and the EMAIL binding comes
// from the `env` the handler is given. It goes to the maker's address from Admin → Settings (falling
// back to ADMIN_NOTIFY_EMAIL). Nothing is sent when nothing is due or there is no address (the reason
// is returned and logged).
// Keep the flags in step with /admin/orders and docs/RUNBOOK.md section 0.

import { PRIVACY_RESPONSE_DAYS, dueDate, daysLeft } from './privacy-requests';
import { site } from './site';

/** Unshipped orders this old (from payment) get a "delay notice due" flag; the shipping page promises a notice before day 30. */
export const DELAY_FLAG_DAYS = 21;
/** Data requests are listed once this few days (or fewer) remain of the 45. */
export const PRIVACY_WARN_DAYS = 7;

export interface DigestItem {
  text: string;
}
export interface Digest {
  delayDue: DigestItem[];
  privacyDue: DigestItem[];
}

export const digestIsEmpty = (d: Digest) =>
  d.delayDue.length + d.privacyDue.length === 0;

export async function buildOwnerDigest(db: D1Database, now: number = Date.now()): Promise<Digest> {
  const all = async <T>(sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).all<T>()).results;

  const delay = await all<{ id: number; paid: string }>(
    `SELECT id, COALESCE(paid_at, created_at) AS paid FROM orders
      WHERE status IN ('pending', 'processing')
        AND COALESCE(paid_at, created_at) <= datetime('now', ?)
      ORDER BY paid ASC LIMIT 100`,
    `-${DELAY_FLAG_DAYS} days`
  );
  const requests = await all<{ id: number; email: string; request_type: string; received_at: string }>(
    `SELECT id, email, request_type, received_at FROM privacy_requests WHERE status = 'open' ORDER BY received_at ASC`
  ).catch((err) => {
    console.error('[owner-digest] privacy_requests unreadable', err);
    return [];
  });

  const days = (since: string) => Math.max(0, Math.floor((now - Date.parse(since.replace(' ', 'T') + 'Z')) / 86_400_000));
  return {
    delayDue: delay.map((o) => ({ text: `Order #${o.id}: paid ${days(o.paid)} days ago, not shipped. Send the delay notice before day 30.` })),
    privacyDue: requests
      .filter((r) => daysLeft(r.received_at, now) <= PRIVACY_WARN_DAYS)
      .map((r) => {
        const left = daysLeft(r.received_at, now);
        return {
          text: `Data request #${r.id} (${r.request_type}, ${r.email}): due ${dueDate(r.received_at)} of ${PRIVACY_RESPONSE_DAYS} days, ${left < 0 ? `OVERDUE by ${-left} days` : `${left} days left`}.`,
        };
      }),
  };
}

export function renderDigest(d: Digest): { subject: string; text: string } {
  const section = (title: string, items: DigestItem[]) =>
    items.length ? `${title}\n${items.map((i) => `  - ${i.text}`).join('\n')}\n` : '';
  const n = d.delayDue.length + d.privacyDue.length;
  return {
    subject: `${site().name}: ${n} thing${n === 1 ? '' : 's'} due today`,
    text:
      section('Delay notices due', d.delayDue) +
      section('Data requests near or past 45 days', d.privacyDue) +
      '\nHow to handle each: docs/RUNBOOK.md (sections 3, 8). Customers who were told "with no reply we cancel and refund" are not tracked here: note the date you sent each delay notice.\n',
  };
}

/** The structured form of Cloudflare's Email Sending binding (same as lib/email/transport.ts). */
interface DigestEmailBinding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string }): Promise<unknown>;
}

export interface DigestEnv {
  /** Cloudflare Email Sending (the `send_email` binding in wrangler.toml). */
  EMAIL?: DigestEmailBinding;
  /** Fallback when the maker has not set an address in Admin → Settings. */
  ADMIN_NOTIFY_EMAIL?: string;
}

/** Same sender as the order emails (lib/email/transport.ts ordersFrom); relative imports only here. */
const digestFrom = () => ({ ...site().emailFrom });

async function digestRecipient(db: D1Database, env: DigestEnv): Promise<string | null> {
  try {
    const row = await db.prepare('SELECT maker_email FROM shop_settings WHERE id = 1').first<{ maker_email: string | null }>();
    if (row?.maker_email) return row.maker_email;
  } catch {
    // fall back to the env value
  }
  return env.ADMIN_NOTIFY_EMAIL ?? null;
}

export async function sendOwnerDigest(
  db: D1Database,
  env: DigestEnv,
  now: number = Date.now()
): Promise<{ sent: boolean; reason?: string; items: number }> {
  const digest = await buildOwnerDigest(db, now);
  const items = digest.delayDue.length + digest.privacyDue.length;
  if (digestIsEmpty(digest)) return { sent: false, reason: 'nothing due', items };
  const to = await digestRecipient(db, env);
  if (!to) return { sent: false, reason: 'no maker email in Settings and ADMIN_NOTIFY_EMAIL not set', items };
  if (!env.EMAIL) return { sent: false, reason: 'EMAIL binding missing', items };
  const { subject, text } = renderDigest(digest);
  try {
    await env.EMAIL.send({ from: digestFrom(), to, subject, text });
    return { sent: true, items };
  } catch (err) {
    return { sent: false, reason: `send failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300), items };
  }
}
