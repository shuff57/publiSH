// The contact form auto-reply (customer tools 1, migration 0102, lib/service-emails.ts): an instant "we have your
// message" note, in the client's own plain words, to the address typed into the site's contact form. Off by default.
//
// It is sent when the shared contact service (lhd-contact) hands this site its copy of a new message
// (app/api/contact/copy): so only on a site whose form sends copies here, and only once per message (a retried copy
// is not new). Rules that keep it from ever being a way to mail a stranger:
// - It goes only to the address on the message (a plain address: isPlainAddress), and says nothing the visitor typed:
//   not their name, not their words.
// - The client's words are plain text without links (lib/service-emails.ts), plus a fixed line saying why it came and a
//   "Don't send me these" link.
// - At most one per MAILBOX a day (mailboxKey: robin+1@gmail.com and r.obin@gmail.com are robin@gmail.com, so a
//   stranger can't get round it with variants), at most HOURLY_CAP an hour and DAILY_CAP a day for the whole site. All
//   three counted in one statement on form_autoreplies (a keyed fingerprint and a time, purged daily once older than 48
//   hours: lib/retention.ts), so two copies at once can't both slip under. lhd-contact also limits how often one
//   visitor can send the form at all.
// - Never to an address the email list holds as bounced or complained (its exact address), nor to a mailbox that pressed
//   "Don't send me these" (autoreply_optout: a keyed fingerprint of the mailbox, its own key; the link is signed,
//   lib/stop-links.ts). Both are checked before the limit is counted, so a blocked address uses up nothing.
// - Never while lhd-contact sends its own note for this form (lib/sites.ts contactServiceNote): nobody gets two.
// - email_log records it under the limit's fingerprint ("fp:..."), never the address.
// - FAILS CLOSED: without a usable AUTH_SECRET there is no fingerprint, and no auto-reply.
// A service message about their own message: the site's normal order-email path, never the newsletter's sender.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { fingerprint, HARD_REASONS, keyedFingerprint, labelledKey, suppressedReason, suppressionKey } from './email-suppression';
import { getServiceEmail, paragraphs } from './service-emails';
import { site } from './site';
import { mailboxKey, normEmail } from './norm-email';
import { isPlainAddress } from './campaign-sender';
import { signedToken, STOP_TOKEN, stopKeys, tokenFingerprint } from './stop-links';
import { publicUrl } from './email/send';
import { EMAIL, escapeHtml, textFooter, wrapHtml } from './email/templates/_layout';
import { toSql } from './zoned-time';

const LABEL = 'form-autoreply:v1:';
const OPT_LABEL = 'autoreply-optout:v1:';
const STOP_LABEL = 'autoreply-stop-link:v1:';
export const PER_ADDRESS_HOURS = 24;
export const HOURLY_CAP = 20;
export const DAILY_CAP = 100;

/** The opt-out list's keys (opt: fingerprints in autoreply_optout; stop: signs the links), or null without a key. */
const optKeys = (secret?: string) => stopKeys(OPT_LABEL, STOP_LABEL, secret);

/**
 * The auto-reply as it is sent: the client's words, then why it came and the stop link, in the site's usual email
 * layout. Nothing from the visitor.
 */
export function autoReplyContent(words: { subject: string; body: string }, siteName: string, stopUrl: string): { subject: string; text: string; html: string } {
  const why = `You are getting this because a message was sent from the contact form on ${siteName} with this address. If that wasn't you, you can ignore this email: we won't write again unless we're answering a message.`;
  const stop = 'Rather not get these notes from our form at all?';
  const paras = paragraphs(words.body);
  const text = [...paras.flatMap((p) => [p, '']), why, '', `${stop} Don't send me these: ${stopUrl}`, '', textFooter()].join('\n');
  const html = wrapHtml(
    `${paras.map((p) => `<p style="margin:0 0 14px 0;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
    <p style="margin:22px 0 8px 0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(why)}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">${escapeHtml(stop)} <a href="${escapeHtml(stopUrl)}" style="color:${EMAIL.muted};">Don't send me these</a>.</p>`,
    paras[0]?.slice(0, 120) ?? ''
  );
  return { subject: words.subject, text, html };
}

/**
 * The secret the contact service sends with each copy (CONTACT_COPY_SECRET, 32+ characters), or null when this site's
 * form doesn't send copies here: then no message arrives here, and so no auto-reply can go.
 */
export function contactCopySecret(): string | null {
  let cf: { CONTACT_COPY_SECRET?: string } = {};
  try {
    cf = getCloudflareContext().env as typeof cf;
  } catch {}
  const s = cf?.CONTACT_COPY_SECRET || process.env.CONTACT_COPY_SECRET || '';
  return s.length >= 32 ? s : null;
}

/**
 * Whether an auto-reply can go on this site: its form sends copies here (CONTACT_COPY_SECRET) AND the site says so
 * (lib/sites.ts contactCopy), the same condition the privacy policy uses to describe copies and the auto-reply; and
 * lhd-contact doesn't send its own note for this form (contactServiceNote).
 */
export const autoReplyConnected = (): boolean => !!site().contactForm && site().contactCopy === true && !site().contactServiceNote && !!contactCopySecret();

/** 'skipped': not a plain address, bounced or complained, or the mailbox said "Don't send me these". */
export type AutoReplyOutcome = 'sent' | 'off' | 'nokey' | 'skipped' | 'limited' | 'failed';

/**
 * Sends the auto-reply for a new message from `email`, if it is switched on and within the limits. `send` is the order
 * path's sendEmail (lib/email/transport.ts), passed in by the route. Never throws: the message itself is already stored.
 */
export async function maybeAutoReply(
  db: D1Database,
  email: string,
  send: (m: { to: string; subject: string; text: string; html: string; logTo: string }) => Promise<{ success: boolean }>,
  now = new Date(),
  secret?: string
): Promise<AutoReplyOutcome> {
  try {
    const settings = await getServiceEmail(db, 'form_autoreply', site().name);
    if (!settings.enabled || !autoReplyConnected()) return 'off';
    const to = normEmail(email);
    if (!isPlainAddress(to)) return 'skipped';
    const [key, keys, listKey] = await Promise.all([labelledKey(LABEL, secret), optKeys(secret), suppressionKey(secret)]);
    if (!key || !keys || !listKey) return 'nokey';
    // Checked before the limit is counted, so a blocked address uses up nothing. Bounces are kept for the exact address.
    const hard = await suppressedReason(db, await fingerprint(to, listKey));
    if (hard && HARD_REASONS.includes(hard)) return 'skipped';
    const box = mailboxKey(to);
    if (await db.prepare('SELECT 1 AS x FROM autoreply_optout WHERE email_hash = ?').bind(await keyedFingerprint(keys.opt, box)).first()) return 'skipped';
    const hash = await keyedFingerprint(key, box);
    const at = toSql(now);
    const ago = (h: number) => toSql(new Date(now.getTime() - h * 3_600_000));
    const claim = await db
      .prepare(
        `INSERT INTO form_autoreplies (email_hash, at) SELECT ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM form_autoreplies WHERE email_hash = ? AND at > ?)
            AND (SELECT COUNT(*) FROM form_autoreplies WHERE at > ?) < ?
            AND (SELECT COUNT(*) FROM form_autoreplies WHERE at > ?) < ?`
      )
      .bind(hash, at, hash, ago(PER_ADDRESS_HOURS), ago(1), HOURLY_CAP, ago(24), DAILY_CAP)
      .run();
    if ((claim.meta?.changes ?? 0) !== 1) return 'limited';
    const stopUrl = `${publicUrl().replace(/\/+$/, '')}/contact/stop/${await signedToken(keys, box)}`;
    const r = await send({ to, ...autoReplyContent(settings, site().name, stopUrl), logTo: `fp:${hash}` });
    return r.success ? 'sent' : 'failed';
  } catch (err) {
    console.error('[form-autoreply] not sent', err instanceof Error ? err.name : 'error');
    return 'failed';
  }
}

/** Whether an auto-reply's stop token is this site's ('nokey' when it can't be checked). */
export async function checkAutoReplyStop(token: string, secret?: string): Promise<'ok' | 'unknown' | 'nokey'> {
  if (!STOP_TOKEN.test(token)) return 'unknown';
  const keys = await optKeys(secret);
  if (!keys) return 'nokey';
  return (await tokenFingerprint(keys, token)) ? 'ok' : 'unknown';
}

/** "Don't send me these" from an auto-reply: stores the mailbox's fingerprint for good. */
export async function stopAutoReplies(db: D1Database, token: string, secret?: string): Promise<'done' | 'unknown' | 'nokey'> {
  if (!STOP_TOKEN.test(token)) return 'unknown';
  const keys = await optKeys(secret);
  if (!keys) return 'nokey';
  const fp = await tokenFingerprint(keys, token);
  if (!fp) return 'unknown';
  await db.prepare(`INSERT OR IGNORE INTO autoreply_optout (email_hash, at) VALUES (?, datetime('now'))`).bind(fp).run();
  return 'done';
}
