// "Open my site" (app/(admin)/admin/open): a site still being made is opened by the publiSH team, so its owner asks them
// here. The same shape as the payment request (lib/payment-setup.ts): one email to the team, remembered from the site's
// own email log so it is still true tomorrow and on another device. Never changes who can see the site.
import { canSendEmail } from './email/transport';
import { sendOpenSiteRequest } from './email/send';
import { homePublished } from './make-it-yours-data';
import { isOpenPreview, isTrial } from './preview';

/** Only a site that is still being made has something to ask for. */
export const canAskToOpen = () => isOpenPreview() && !isTrial();

/** `direct`: one press sends it. `sent`: already asked in the last month. `manual`: no mail here, so the owner writes.
 *  `early`: there is no page to open yet. */
export type OpenRequestMode = 'manual' | 'direct' | 'sent' | 'early';

export async function openRequestMode(db: D1Database): Promise<OpenRequestMode> {
  const recent = await db.prepare(
    `SELECT 1 FROM email_log WHERE kind = 'open_site' AND success = 1 AND error IS NULL
     AND created_at >= datetime('now', '-30 days') LIMIT 1`
  ).first();
  if (recent) return 'sent';
  if (!(await homePublished(db))) return 'early';
  return canSendEmail() ? 'direct' : 'manual';
}

export async function requestOpen(db: D1Database): Promise<'busy' | 'failed' | 'unsure' | OpenRequestMode> {
  // Two presses, or two tabs, are one request.
  const claim = await db.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ('open-site:site', unixepoch(), 1)
     ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start
     WHERE window_start < unixepoch() - 300 RETURNING window_start`
  ).first<{ window_start: number }>();
  if (!claim) return 'busy';
  try {
    const mode = await openRequestMode(db);
    if (mode !== 'direct') return mode;
    const result = await sendOpenSiteRequest();
    // The mail service took it but did not answer in time: it may be on its way.
    return result.success ? 'sent' : result.attempted ? 'unsure' : 'failed';
  } finally {
    await db.prepare("DELETE FROM rate_limits WHERE key = 'open-site:site' AND window_start = ?").bind(claim.window_start).run();
  }
}
