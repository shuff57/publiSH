// Email campaigns: bounces and complaints, read from the sending account's Inbox and Junk by the hour's full run before
// it sends (spec "Sending": publiSH polls; no public route). Relative imports only; the suppression key is passed in.
//
// MESSAGE-ID, NOT VERP (Phase 3, lhd-ops phase-3.md §24): Stalwart holds the envelope to the account's own address
// (news@news.<client>), so a per-message envelope is impossible. Each campaign send's Message-ID is instead
// send-<send id>-<tag>.<campaign id>@<From domain>, where the tag is a keyed hash of the send id AND the campaign
// (sendTag). Our bounce notices (RFC 3464) and complaint reports (ARF) carry the original message; its Message-ID names
// exactly one email_sends row.
//
// FORGED REPORTS DO NOTHING. Anyone can mail news@news.<client> a fake report. A report is acted on only when ALL:
// - the original message's Message-ID tag verifies (only this site, with its key, can make one);
// - the recipient the report names (a DSN's Final- or Original-Recipient, an ARF report's Original-Rcpt-To) is that
//   row's address (or, for a row past 90 days that holds only the fingerprint, has that fingerprint);
// - the row may have gone out: 'sent', 'sending' (a crash after the server took it) or 'failed' for any reason but our
//   own queue's expiry (e.g. an uncertain 502 during the server's restart, when it may have been queued). Acting on a
//   send marks it and deletes the address's rows, so each send is acted on at most once (review #83).
// What gets suppressed is ALWAYS THE ROW'S OWN ADDRESS, never an address read from the report (review #83, HIGH: a
// subscriber's real tag with someone else's Final-Recipient beside their own Original-Recipient must not suppress that
// someone). A report's addresses only FIND the row. A report without a verifiable Message-ID is never acted on (the
// owner's choice A, 2026-12-12): marked judged, left, and logged. A recipient sees only their own Message-ID, so at most
// they can suppress themselves, once.
//
// WHAT IT DOES (Phase 3's rules):
// - Action: failed, a 5.x.x status AND a remote "Diagnostic-Code: smtp; 5xx …": the campaign's bounced count goes up
//   (once), and the address gets a 'bounced' fingerprint, leaves the list and loses its send rows (one batch).
// - Action: failed with NO Diagnostic-Code, in a report OUR OWN server wrote (its Reporting-MTA, OUR_REPORTING_MTA):
//   our queue gave up on it. With no Remote-MTA it was held (the newsletter IP's caps) until it expired: marked failed
//   ('held_expired') and logged, because publiSH's budget and the server's caps are out of step. With a Remote-MTA the
//   remote never answered (unreachable): marked failed ('unreachable_expired'). Neither is suppressed or counted as
//   bounced. Every failed block is checked for a remote 5xx first (that wins). A failure with no code in a report
//   anyone else wrote is left alone (review #83: a remote 5.2.2 without a code is not our expiry).
// - Action: delayed, relayed, delivered or expanded: only deleted.
// - An ARF report: a 'complained' fingerprint, the same way. A fingerprint is never downgraded.
// - A verified report whose send row is already gone (handled before): deleted.
// - Anything else (a person's reply, an unverifiable or mismatched report, a failure we can't classify): left where it
//   is, marked judged (a keyword), so it is never read again and a pile of them can never hold real bounces back.
// A message is deleted only after its database batch has committed; doing the same message twice counts it once.
import { fingerprint, suppressStatement } from './email-suppression';
import { normEmail } from './norm-email';
import { bufferToHex, constantTimeEqual } from './auth/hex';
import type { CampaignMailbox, InboxMessage } from './campaign-sender';

/** The most inbox messages one run reads. */
export const MAX_BOUNCES_PER_RUN = 25;

const enc = new TextEncoder();
async function hmac(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', k, enc.encode(message)));
}

/** The key for Message-ID tags: its own, derived from the site's suppression key (never the fingerprint key itself). */
const tagKey = (key: string) => hmac(key, 'publish-send-tag-key:v2');

/** The keyed tag in a send's Message-ID (12 hex characters), over the send id and its campaign. */
export const sendTag = async (key: string, sendId: number, campaignId: number) => (await hmac(await tagKey(key), `${sendId}.${campaignId}`)).slice(0, 12);

/** The Message-ID (no angle brackets) for a campaign send: send-<id>-<tag>.<campaign>@<domain of From>. */
export async function sendMessageId(key: string, sendId: number, campaignId: number, fromEmail: string): Promise<string> {
  return `send-${sendId}-${await sendTag(key, sendId, campaignId)}.${campaignId}@${fromEmail.slice(fromEmail.lastIndexOf('@') + 1).toLowerCase()}`;
}

const SEND_ID = /^message-id:[ \t]*<?send-(\d{1,12})-([0-9a-f]{12})\.(\d{1,12})@/im;
/**
 * Quoted-printable text decoded (soft line breaks joined, =XX bytes turned back). Our Stalwart sends the returned
 * original (message/rfc822) quoted-printable (Phase 3's samples: not RFC 2046-legal, but what it does), so a long
 * Message-ID can be split across lines with a trailing "=".
 */
export function qpDecode(text: string): string {
  const bytes: number[] = [];
  const src = text.replace(/=\r?\n/g, '');
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (src[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3))) {
      bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (c < 0x80) bytes.push(c);
    else for (const b of new TextEncoder().encode(src[i])) bytes.push(b);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/**
 * The send id, tag and campaign from the original message's headers (its Message-ID line), or null. The part may come
 * quoted-printable (our Stalwart) or already decoded (a server that decodes the part for us): both are read.
 */
export function readSendId(headers: string): { id: number; tag: string; campaign: number } | null {
  const read = (text: string) => {
    // Folded header lines (a continuation starts with a space or tab) are joined first, as in blocks().
    const top = (text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)[0] ?? '').replace(/\n[ \t]+/g, ' ');
    const m = SEND_ID.exec(top);
    return m ? { id: Number(m[1]), tag: m[2].toLowerCase(), campaign: Number(m[3]) } : null;
  };
  return read(headers) ?? (/=\r?\n|=[0-9A-F]{2}/.test(headers) ? read(qpDecode(headers)) : null);
}

/** A report's fields ("Name: value" lines; continuation lines joined), per block (blank-line separated). */
function blocks(text: string): Record<string, string>[] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n[ \t]+/g, ' ')
    .split(/\n\s*\n/)
    .map((b) => {
      const out: Record<string, string> = {};
      for (const line of b.split('\n')) {
        const i = line.indexOf(':');
        if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      return out;
    });
}

/** "rfc822; a@b.example" → "a@b.example". */
const addressOf = (v: string | undefined) => normEmail((v ?? '').replace(/^[^;]*;/, '').replace(/[<>]/g, '').trim());

/**
 * A DSN's per-recipient results; `recipients` holds the Final-Recipient and the Original-Recipient (forwarding, aliases).
 * `remote5xx`: the Diagnostic-Code is the receiving server's own 5xx reply ("smtp; 550 …"), the only proof of a refusal.
 */
export function parseDsn(text: string): { recipients: string[]; action: string; status: string; diagnostic: string; remote5xx: boolean; remoteMta: string }[] {
  return blocks(text)
    .filter((b) => b['final-recipient'] || b['original-recipient'])
    .map((b) => {
      const diagnostic = b['diagnostic-code'] ?? '';
      return {
        recipients: [b['final-recipient'], b['original-recipient']].filter((v): v is string => !!v).map(addressOf),
        action: (b.action ?? '').toLowerCase(),
        status: b.status ?? '',
        diagnostic,
        remote5xx: /^smtp\s*;\s*5\d\d\b/i.test(diagnostic),
        remoteMta: b['remote-mta'] ?? '',
      };
    });
}

/**
 * The server that wrote a DSN (its per-message Reporting-MTA, "dns; host"), lower case, without a trailing dot ('' if
 * none). Read from the first block only: the per-message fields come first (RFC 3464 2.2).
 */
export function reportingMta(text: string): string {
  const v = blocks(text)[0]?.['reporting-mta'] ?? '';
  return v.replace(/^[^;]*;/, '').trim().toLowerCase().replace(/\.$/, '');
}

/**
 * Our own mail server's name as it writes it in Reporting-MTA: live Stalwart writes "dns;smtp.lefthanddev.com" (Phase 3
 * confirmed it, lhd-ops phase-3.md "Bounce Reporting-MTA", 2026-12-12; the lab's is mail2.lab.example). A report naming
 * any other server is never read as our own queue's expiry. If the server's hostname changes, this must change with it.
 */
export const OUR_REPORTING_MTA = ['smtp.lefthanddev.com'];

/** A failed row's errors that mean our own queue gave up on it: a later report about it is never acted on. */
const EXPIRY_ERRORS = ['held_expired', 'unreachable_expired'];

/** An ARF report's envelope sender and recipient (blocks merged in a loop: a crafted report of thousands is fine). */
export function parseArf(text: string): { mailFrom: string; rcptTo: string } {
  const f: Record<string, string> = {};
  for (const b of blocks(text)) for (const [k, v] of Object.entries(b)) if (!(k in f)) f[k] = v;
  return { mailFrom: f['original-mail-from'] ?? '', rcptTo: addressOf(f['original-rcpt-to']) };
}

/** A message whose report couldn't be read (a failed download) is tried again for this long, then marked and left. */
export const STUCK_HOURS = 48;
/**
 * The most server and database calls one poll can make, charged to the run's budget up front (so a poll that throws
 * midway is still paid for): the list, up to 3 downloads (2 report parts and the original's headers), a row read and a
 * batch per message, the delete and the mark.
 */
export const POLL_OPS_BOUND = 1 + MAX_BOUNCES_PER_RUN * (3 + 1 + 1) + 2;

export interface PollResult {
  read: number;
  bounced: number;
  complained: number;
  deleted: number;
  left: number;
  /** Not judged this time (a report part couldn't be downloaded, or handling it failed): read again next hour. */
  deferred: number;
  /** Messages that should have been marked judged but the server didn't take the mark: they will be read again. */
  markFailed: number;
  /** Sends our own server held until its queue expired: marked failed, not suppressed. */
  expired: number;
  /** Sends our own server gave up on because the remote never answered: marked failed, not suppressed. */
  unreachable: number;
  /** Reports left alone because they carried no Message-ID of ours that verifies. */
  unverified: number;
  /** Database and server calls made. */
  calls: number;
}

type Verdict =
  | { act: 'bounced' | 'complained'; sendId: number; email: string }
  | { act: 'expired'; sendId: number; reason: 'held_expired' | 'unreachable_expired' }
  | { act: 'delete' }
  | { act: 'leave'; unverified?: boolean }
  | { act: 'retry' };

/** The original message's part (text/rfc822-headers, or the headers of a message/rfc822), as read. */
const ORIGINAL = ['text/rfc822-headers', 'message/rfc822'];

/** Whether the address a report names is this row's: the address itself, or (a row past 90 days) its fingerprint. */
async function isRowAddress(named: string, rowEmail: string, key: string): Promise<boolean> {
  if (!named) return false;
  if (rowEmail.startsWith('fp:')) return (await fingerprint(named, key)) === rowEmail.slice(3);
  return named === normEmail(rowEmail);
}

/** What to do with one inbox message (see the top of the file). */
async function judge(db: D1Database, msg: InboxMessage, key: string, now: number, ourMtas: string[]): Promise<Verdict & { calls: number }> {
  // A part that couldn't be read this time: try again later, never judged on what's missing; only one stuck for more
  // than STUCK_HOURS is marked and left, so it can't hold the queue back for ever.
  if (msg.parts.some((p) => p.transient)) {
    const at = Date.parse(msg.receivedAt);
    return Number.isFinite(at) && now - at > STUCK_HOURS * 3_600_000 ? { act: 'leave', calls: 0 } : { act: 'retry', calls: 0 };
  }
  const dsn = msg.parts.find((p) => p.type === 'message/delivery-status' && p.text);
  const arf = msg.parts.find((p) => p.type === 'message/feedback-report' && p.text);
  if (!dsn && !arf) return { act: 'leave', calls: 0 };
  const original = msg.parts.find((p) => ORIGINAL.includes(p.type) && p.text);
  const sent = original ? readSendId(original.text!) : null;
  // No Message-ID of ours that verifies: never acted on (a forged report could name anyone).
  if (!sent || !constantTimeEqual(sent.tag, await sendTag(key, sent.id, sent.campaign))) return { act: 'leave', unverified: true, calls: 0 };
  const row = await db
    .prepare('SELECT id, email, campaign_id, status, error FROM email_sends WHERE id = ?')
    .bind(sent.id)
    .first<{ id: number; email: string; campaign_id: number; status: string; error: string | null }>();
  if (!row) return { act: 'delete', calls: 1 };
  if (row.campaign_id !== sent.campaign) return { act: 'leave', calls: 1 };
  // Only a send that may have gone out (see the top of the file); anything else (already bounced, queued, skipped, or
  // failed because our own queue gave up on it) is not acted on.
  const mayHaveGone = row.status === 'sent' || row.status === 'sending' || (row.status === 'failed' && !EXPIRY_ERRORS.includes(row.error ?? ''));
  if (!mayHaveGone) return { act: 'delete', calls: 1 };
  // The address acted on is the row's own (review #83, HIGH). For a row past 90 days only its fingerprint is kept; the
  // named address whose fingerprint matched IS that address (needed to take it off the list), never any other.
  let own = row.email.startsWith('fp:') ? '' : normEmail(row.email);
  const matches = async (named: string) => {
    if (!(await isRowAddress(named, row.email, key))) return false;
    own ||= named;
    return true;
  };
  if (arf) {
    const { rcptTo } = parseArf(arf.text!);
    return (await matches(rcptTo)) ? { act: 'complained', sendId: row.id, email: own, calls: 1 } : { act: 'leave', calls: 1 };
  }
  const results = parseDsn(dsn!.text!);
  const mine: typeof results = [];
  for (const r of results) for (const a of r.recipients) if (await matches(a)) { mine.push(r); break; }
  const failed = mine.filter((r) => r.action === 'failed');
  if (failed.length) {
    // A remote 5xx refusal in ANY failed block: bounced (checked across all of them first).
    if (failed.some((r) => /^5\./.test(r.status) && r.remote5xx)) return { act: 'bounced', sendId: row.id, email: own, calls: 1 };
    // No Diagnostic-Code, in a report our own server wrote: our queue gave up. Anything else: left alone.
    const mta = reportingMta(dsn!.text!);
    const noCode = failed.find((r) => !r.diagnostic);
    if (noCode && ourMtas.includes(mta)) {
      // Our queue gave up: a 'sent' or 'sending' row is marked failed; one already failed has nothing left to mark.
      if (row.status === 'failed') return { act: 'delete', calls: 1 };
      return { act: 'expired', sendId: row.id, reason: noCode.remoteMta ? 'unreachable_expired' : 'held_expired', calls: 1 };
    }
    // Logged, so a rename of our own server (its Reporting-MTA) shows up instead of every expiry quietly left alone.
    if (noCode) console.log('[campaigns] a failure with no code from another Reporting-MTA left alone:', mta.replace(/[^a-z0-9.-]/g, '?').slice(0, 100) || '(none)');
    return { act: 'leave', calls: 1 };
  }
  // Only a delay or another passing notice about this row's own recipient: deleted. A report naming anyone else (or
  // nobody): left, since a real tag with someone else's address in it is not a notice about this send.
  return mine.length ? { act: 'delete', calls: 1 } : { act: 'leave', calls: 1 };
}

/** Reads up to `limit` inbox messages and handles the bounces and complaints among them. */
export async function pollBounces(db: D1Database, mailbox: CampaignMailbox, key: string, limit = MAX_BOUNCES_PER_RUN, now = Date.now(), ourMtas = OUR_REPORTING_MTA): Promise<PollResult> {
  const out: PollResult = { read: 0, bounced: 0, complained: 0, deleted: 0, left: 0, deferred: 0, markFailed: 0, expired: 0, unreachable: 0, unverified: 0, calls: 0 };
  const got = await mailbox.list(limit);
  if ('error' in got) return { ...out, calls: 1 };
  out.read = got.messages.length;
  out.calls += got.calls;
  const done: string[] = [];
  const seen: string[] = [];
  for (const msg of got.messages) {
    // One message failing (a database error, anything) never stops the others: it is read again next hour.
    try {
      const v = await judge(db, msg, key, now, ourMtas);
      out.calls += v.calls;
      if (v.act === 'retry') {
        out.deferred++;
        continue;
      }
      if (v.act === 'leave') {
        // Judged and left alone (a reply, an unverifiable report): marked, so it never blocks the queue again.
        seen.push(msg.id);
        out.left++;
        if (v.unverified) out.unverified++;
        continue;
      }
      if (v.act === 'expired') {
        // Our own server held it until its queue expired: not the recipient's fault. Marked failed, never suppressed.
        out.calls++;
        await db.batch([
          db.prepare(`UPDATE email_campaigns SET sent_count = MAX(sent_count - 1, 0) WHERE id = (SELECT campaign_id FROM email_sends WHERE id = ? AND status = 'sent')`).bind(v.sendId),
          db.prepare(`UPDATE email_sends SET status = 'failed', error = ? WHERE id = ? AND status IN ('sent', 'sending')`).bind(v.reason, v.sendId),
        ]);
        if (v.reason === 'held_expired') out.expired++;
        else out.unreachable++;
        done.push(msg.id);
        continue;
      }
      if (v.act !== 'delete') {
        const addr = normEmail(v.email);
        const hash = await fingerprint(addr, key);
        if (!hash) {
          seen.push(msg.id);
          out.left++;
          continue;
        }
        // One batch: count it once (only while the row still says it went out), mark it, suppress without ever
        // downgrading, and take the address off the list with its send rows.
        out.calls++;
        await db.batch([
          db
            .prepare(`UPDATE email_campaigns SET bounced_count = bounced_count + 1 WHERE ? = 'bounced' AND id = (SELECT campaign_id FROM email_sends WHERE id = ? AND status = 'sent')`)
            .bind(v.act, v.sendId),
          db.prepare(`UPDATE email_sends SET status = 'bounced' WHERE id = ? AND status IN ('sent', 'sending', 'failed')`).bind(v.sendId),
          suppressStatement(db, hash, v.act),
          db.prepare('DELETE FROM newsletter_subscribers WHERE email = ?').bind(addr),
          // The acted-on row by its id too, so the send is acted on at most once whatever letter case it was stored in.
          db.prepare('DELETE FROM email_sends WHERE email = ? OR email = ? OR id = ?').bind(addr, `fp:${hash}`, v.sendId),
        ]);
        if (v.act === 'bounced') out.bounced++;
        else out.complained++;
      }
      done.push(msg.id);
    } catch {
      out.deferred++;
    }
  }
  if (done.length) {
    out.calls++;
    if (await mailbox.destroy(done)) out.deleted = done.length;
  }
  if (out.expired) console.error('[campaigns] the mail server held', out.expired, 'sends until its queue expired: the budget and its caps are out of step');
  if (out.unverified) console.log('[campaigns] reports without a Message-ID of ours left alone:', out.unverified);
  if (seen.length) {
    out.calls++;
    // A mark the server didn't take is counted and logged: those messages come back next hour (no silent stall).
    if (!(await mailbox.markSeen(seen).catch(() => false))) {
      out.markFailed = seen.length;
      console.error('[campaigns] the mail server did not take the judged mark on', seen.length, 'inbox messages');
    }
  }
  return out;
}
