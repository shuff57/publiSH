// Email campaigns, step 3: the hourly run (custom-worker.js scheduled(), on the hourly trigger only). It starts due
// campaigns, makes each due occurrence of a repeating one, and sends queued addresses under the hourly cap.
// Runs outside Next.js: relative imports only, everything from `env`.
//
// IT DOES NOTHING unless every lock passes (lib/campaign-locks.ts), checked cheapest first: a sender, the suppression
// key (AUTH_SECRET), the site's https address, not a preview/trial/showcase, a postal address, then (one network call)
// the "Email newsletters" add-on, the records-green domain and the cap from the board's signed answer. In step 3 there is no sender, so it always
// stops at the first check.
//
// NOBODY GETS AN EMAIL TWICE:
// - When a run starts, its recipients are fixed: everyone confirmed by its send time is enqueued as 'queued' ONCE, in the
//   same batch as the status change (UNIQUE(campaign_id, email)); it is never built again, so a deleted row is never
//   refilled. A repeat's occurrence is one run per (parent, send time): a unique index.
// - Right before each send, the address is checked again (still confirmed, no suppression fingerprint of any kind);
//   someone who left meanwhile is 'skipped' (leaving also deletes their rows outright).
// - First a slot in the hour's cap is reserved (an upsert that only raises the count below the cap), then the row is
//   claimed queued → 'sending' with a fresh leave token (stored hashed) in one UPDATE that also re-checks the address;
//   a missed claim gives the slot back. Only then is the sender called. A row left in 'sending' is never retried.
// - A failure the sender marks retryable (the server never took it, e.g. a 4xx at RCPT, Phase 3's created-but-'final'
//   submission) puts the row back in the queue and stops the run: the next hour tries again. After 24 hours of that, the run is marked failed with one plain line.
//
// LIMITS (Workers, assumed, not measured here): a paid plan allows 1,000 subrequests and 30 s CPU per invocation. Each
// send costs one sender request plus 3 D1 calls (reserve, claim, mark), treated as subrequests to be safe; cards are
// charged before they're read (a class 3, a piece 1); one run makes at most MAX_OPS (880, plus ~20 fixed) such calls, PER_RUN (200, the default cap) sends, on MAX_CAMPAIGNS_PER_RUN (5) campaigns. An
// owner cap above 200 is reached by running every 5 minutes (step 6, owner 2026-12-12; lib/crons.ts): the first run of each
// UTC hour is its full run (the board's flags, the bounce poll, starting what's due) and records the hour's cap; the
// other eleven only send, each at most PER_RUN, all of them under the one hour's cap (2,000 at most: 2,400 possible). A
// retryable failure or SAME_FAILURE_STOP pauses the rest of the hour, so a refusing server is tried once an hour.
import { site, siteTimeZone } from './site';
import { isOpenPreview } from './preview';
import { hasMailingAddress } from './email/templates/_layout';
import { ADD_ON_READY } from './hosting-plans';
import { ownReportKey } from './signed-report';
import { fetchOwnFlags, flagsAnswerCount, flagsAnsweredAt } from './signed-flags';
import type { MarketingFlags } from './marketing-todo-items';
import { campaignSender, domainOf, guarded, isPlainAddress, type CampaignSender } from './campaign-sender';
import { MAX_BOUNCES_PER_RUN, POLL_OPS_BOUND, pollBounces, sendMessageId } from './campaign-bounces';
import { LEGAL } from './legal';
import { fingerprint, suppressionKey } from './email-suppression';
import { hashToken } from './token-hash';
import { cardsFor } from './campaign-cards';
import { renderCampaign, storedBlocks, type Block } from './campaign-blocks';
import { AUTO_OPS_BOUND, FRESH, MAX_TRIGGERS_PER_RUN, startDueAutomatics, stillDue } from './campaign-auto';
import { locksFrom, type Lock } from './campaign-locks';
import { dropForClientLock, holdStalled, noteClientLock } from './campaign-stall';
import { occurrenceLocal, occurrenceUtc, type Repeat } from './campaign-schedule';
import { toSql } from './zoned-time';
import { audienceCondition } from './contact-groups';

/** The most sends one invocation makes (see LIMITS above): the default cap, so an hourly run can use a whole hour's cap. */
export const PER_RUN = 200;
/** Campaigns one invocation starts or works on; the rest wait for the next hour. */
export const MAX_CAMPAIGNS_PER_RUN = 5;
/**
 * Database and sender calls one invocation may make for sending (see LIMITS above): 1,000 assumed, less about 20 fixed
 * ones every run makes anyway (the board's answer, starting due runs, the campaign list, the closing updates).
 */
export const MAX_OPS = 880;
/** What looking up one card costs: a class reads the class and its dates (up to 3 queries), a piece 1. */
export const CLASS_CARD_OPS = 3;
export const PIECE_CARD_OPS = 1;
/** A send this late (sending was off meanwhile) doesn't go: old news is worse than none. */
export const LATE_HOURS = 48;
/** This many sends in a row refused the same way: the run stops for this hour (the server is turning everything away). */
export const SAME_FAILURE_STOP = 10;
/**
 * A row claimed ('sending') this recently may still come back to the queue (a retryable failure): its campaign isn't done
 * yet. Older ones are the crashed ones, never retried, counted as couldn't-be-confirmed.
 */
export const IN_FLIGHT_GRACE_MS = 3_600_000;
/** A board answer older than this counts as none when sending (the add-on may have been switched off since). */
export const FLAGS_STALE_MS = 2 * 3_600_000;
/** Shown on a repeating email whose occurrence was skipped as too late ("2027-01-02T09:00" on the site's clock). */
export const repeatLateNote = (local: string) => `The one due ${local.replace('T', ' at ')} was skipped: it was more than two days late because sending was off.`;
export const LATE_NOTE = 'This email was due more than two days ago while sending was off, so it wasn’t sent. Schedule it again when you’re ready.';
/** After this long with the server refusing everything, a run is marked failed. */
export const FAIL_AFTER_HOURS = 24;
export const FAILED_NOTE = 'Your mail server couldn’t be reached for a day, so sending stopped. Nobody got this email twice; ask us to look.';

export interface RunEnv {
  DB: D1Database;
  AUTH_SECRET?: string;
  NEXT_PUBLIC_SITE_URL?: string;
  PREVIEW?: string;
  TRIAL?: string;
  REPORT_KEY?: string;
  TRIAL_STATUS_URL?: string;
  [k: string]: unknown;
}

export interface RunDeps {
  now?: Date;
  /** Tests: the sender (default: campaignSender(), null in step 3). */
  sender?: CampaignSender | null;
  /** Tests: the board's answer (default: asked over the signed request). */
  flags?: (now: Date) => Promise<MarketingFlags>;
  /** Tests: when that answer was had (ms); older than FLAGS_STALE_MS before `now` counts as none. */
  flagsAt?: number;
  /** Tests: the clock (ms) the run measures its own elapsed time by (default Date.now). */
  clock?: () => number;
}

/**
 * ran: false with locks: a lock holds. With `wait` (no locks): a later run of the hour with nothing to do: the hour's full
 * run found a lock or hasn't run ('closed'), the server refused and the hour is paused ('paused'), or nothing is queued
 * ('idle').
 */
/**
 * The mail server restarts every night during its backup, which starts at 00:40 UTC (it stops and starts the server;
 * Phase 3 moved it there from about 03:46 on 2026-12-12). A request cut by the restart after the message was queued comes
 * back as an uncertain 502: failed, never retried. So no run sends from 00:35 to 00:55 UTC (minutes of the UTC day, end
 * not included). If the backup moves, this moves with it.
 */
export const MAIL_RESTART_UTC = { from: 0 * 60 + 35, to: 0 * 60 + 55 };
/** Whether `d` falls in the mail server's nightly restart window. */
const inRestart = (d: Date) => {
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return minute >= MAIL_RESTART_UTC.from && minute < MAIL_RESTART_UTC.to;
};

export type RunResult = { ran: false; locks: Lock[]; wait?: 'closed' | 'paused' | 'idle' | 'stale' | 'restart' } | { ran: true; full: boolean; started: number; sent: number; skipped: number; failed: number; requeued: number; finished: number; bounced: number; complained: number; inboxDeferred: number; inboxMarkFailed: number; autoStarted: number };

const newToken = () => crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
/** The UTC hour a send is counted in: "2026-12-11T19". */
export const hourKey = (d: Date) => d.toISOString().slice(0, 13);
/** The UTC day its hours add up to: "2026-12-11". */
const hour0 = (d: Date) => d.toISOString().slice(0, 10);

/** The site's public https origin from the Worker's vars, or null (no leave link can be made without it). */
function originOf(env: RunEnv): string | null {
  try {
    const u = new URL(String(env.NEXT_PUBLIC_SITE_URL ?? ''));
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

type CampaignRow = { id: number; subject: string; preheader: string; blocks_json: string; status: string; repeat: Repeat; local_at: string | null; runs: number; send_at: string; failing_since: string | null; audience: string | null };

/** A scheduled email whose audience no longer resolves (its tag was deleted) goes back to a draft with this line. */
export const AUDIENCE_GONE_NOTE = 'The tag this email was for no longer exists, so it went back to a draft and nobody got it. Choose who gets it and schedule it again.';
/** A run for part of the list that found nobody on the list in it. */
export const NOBODY_NOTE = 'Nobody on your email list was in this group when it went, so nobody got it.';
/** A held campaign (lib/campaign-stall.ts) whose rest went while it waited: send records are kept 90 days, or they left. */
export const HELD_GONE_NOTE = 'This email waited for your choice for too long, so the people it hadn’t reached yet didn’t get it.';
/**
 * Everyone confirmed by the run's send time: the run's recipients, enqueued ONCE, in the batch that starts the run.
 * A campaign's audience (lib/contact-groups.ts) adds one condition: only the part of the list in its group or with its
 * tag. It only ever narrows the list; an audience that doesn't resolve never starts at all (never the whole list).
 */
const ENQUEUE = `INSERT OR IGNORE INTO email_sends (campaign_id, email, leave_hash, status)
  SELECT %ID%, email, 'queued:' || lower(hex(randomblob(16))), 'queued' FROM newsletter_subscribers
   WHERE confirmed_at IS NOT NULL AND confirmed_at <= ?`;

/**
 * Starts due one-offs and makes the latest due occurrence of each repeating campaign (missed ones are skipped). Each start
 * is ONE batch: the status change (compare-and-set on what was read, so a call-back or a reschedule in between wins) and
 * the run's recipients together, so a run is never 'sending' without its queue and its queue is never built again.
 * One that is more than LATE_HOURS late (sending was off) is not sent: a one-off goes back to a draft with a plain line.
 */
async function startDue(db: D1Database, now: Date, tz: string): Promise<number> {
  const nowSql = toSql(now);
  const lateSql = toSql(new Date(now.getTime() - LATE_HOURS * 3_600_000));
  let started = 0;
  const due = (await db.prepare(`SELECT * FROM email_campaigns WHERE kind = 'campaign' AND status = 'scheduled' AND send_at <= ? ORDER BY send_at, id LIMIT ?`).bind(nowSql, MAX_CAMPAIGNS_PER_RUN).all<CampaignRow>()).results ?? [];
  for (const c of due) {
    const who = await audienceCondition(db, c.audience ?? null, now);
    if (!who) {
      // Its tag was deleted: back to a draft, never the whole list (lib/contact-tags.ts deleteTag also does this).
      await db
        .prepare(`UPDATE email_campaigns SET status = 'draft', send_at = NULL, local_at = NULL, repeat = 'none', runs = 0, fail_note = ?, updated_at = ? WHERE id = ? AND status = 'scheduled' AND send_at = ?`)
        .bind(AUDIENCE_GONE_NOTE, nowSql, c.id, c.send_at)
        .run();
      continue;
    }
    if (c.repeat === 'none' || !c.local_at) {
      if (c.send_at < lateSql) {
        await db
          .prepare(`UPDATE email_campaigns SET status = 'draft', send_at = NULL, local_at = NULL, fail_note = ?, updated_at = ? WHERE id = ? AND status = 'scheduled' AND send_at = ?`)
          .bind(LATE_NOTE, nowSql, c.id, c.send_at)
          .run();
        continue;
      }
      const [flip] = await db.batch([
        db.prepare(`UPDATE email_campaigns SET status = 'sending', started_at = ? WHERE id = ? AND status = 'scheduled' AND send_at = ? AND send_at <= ? RETURNING id`).bind(nowSql, c.id, c.send_at, nowSql),
        db
          .prepare(`${ENQUEUE.replace('%ID%', '?')}${who.sql} AND EXISTS (SELECT 1 FROM email_campaigns WHERE id = ? AND status = 'sending' AND started_at = ?)`)
          .bind(c.id, c.send_at, ...who.args, c.id, nowSql),
      ]);
      if ((flip.results ?? []).length) started++;
      continue;
    }
    // The latest occurrence that is due; the next one after it becomes the template's send time.
    let k = c.runs;
    while (true) {
      const after = occurrenceUtc(c.local_at, c.repeat, k + 1, tz);
      if (!after || after.getTime() > now.getTime()) break;
      k++;
    }
    const at = occurrenceUtc(c.local_at, c.repeat, k, tz);
    const next = occurrenceUtc(c.local_at, c.repeat, k + 1, tz);
    if (!at || !next) continue;
    const atSql = toSql(at);
    const nextSql = toSql(next);
    const late = atSql < lateSql;
    // One batch: move the template on (only from exactly what was read), make the occurrence's run from the template as
    // it now is (one per occurrence: a unique index), and its recipients.
    const results = await db.batch([
      db
        .prepare(`UPDATE email_campaigns SET runs = ?, send_at = ?, fail_note = ? WHERE id = ? AND status = 'scheduled' AND runs = ? AND send_at = ? AND local_at = ? AND repeat = ? RETURNING id`)
        .bind(k + 1, nextSql, late ? repeatLateNote(occurrenceLocal(c.local_at, c.repeat, k) ?? '') : null, c.id, c.runs, c.send_at, c.local_at, c.repeat),
      ...(late
        ? []
        : [
            db
              .prepare(
                `INSERT OR IGNORE INTO email_campaigns (kind, subject, preheader, blocks_json, status, send_at, started_at, parent_id, audience)
                 SELECT 'campaign', subject, preheader, blocks_json, 'sending', ?, ?, id, audience FROM email_campaigns
                  WHERE id = ? AND status = 'scheduled' AND runs = ? AND send_at = ?`
              )
              .bind(atSql, nowSql, c.id, k + 1, nextSql),
            db
              .prepare(`${ENQUEUE.replace('%ID%', '(SELECT id FROM email_campaigns WHERE parent_id = ? AND send_at = ?)')}${who.sql} AND EXISTS (SELECT 1 FROM email_campaigns WHERE parent_id = ? AND send_at = ? AND status = 'sending')`)
              .bind(c.id, atSql, atSql, ...who.args, c.id, atSql),
          ]),
    ]);
    if (!late && (results[1]?.meta?.changes ?? 0) > 0) started++;
  }
  return started;
}

export async function runCampaigns(env: RunEnv, deps: RunDeps = {}): Promise<RunResult> {
  const db = env.DB;
  const now = deps.now ?? new Date();
  const facts = { showcase: !!site().showcase, preview: isOpenPreview(env as { PREVIEW?: string; TRIAL?: string }), sender: false, key: false, addon: false, records: false, paused: false, unchecked: false, address: false };
  // No https address means no leave link can be made: as good as no sender (same lock line).
  const origin = originOf(env);
  // The sender for this site's own domain (lib/campaign-sender.ts), checked against the address the run sends as.
  const sender = deps.sender === undefined ? campaignSender(env, origin, site().name) : deps.sender;
  facts.sender = !!sender && !!origin;
  const key = facts.sender ? await suppressionKey(String(env.AUTH_SECRET ?? ''), site().key) : null;
  facts.key = !!key;
  facts.address = hasMailingAddress();
  if (locksFrom({ ...facts, addon: true, records: true }).length || !origin || !sender || !key) return { ran: false, locks: locksFrom(facts) };
  // The mail server's nightly restart: nothing is claimed, polled or sent; the next run after it carries on.
  if (inRestart(now)) return { ran: false, locks: [], wait: 'restart' };
  // The time now, as the run goes on (a long run that starts at 00:34 stops sending once 00:35 comes: review #83).
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  const current = () => new Date(now.getTime() + (clock() - startedAt));
  const hour = hourKey(now);
  // The run goes every 5 minutes (lib/crons.ts). The first run of each hour is its full run: it claims the hour (once),
  // asks publiSH for the flags, polls bounces and starts what is due. The hour's other runs only send, under the cap
  // the full run recorded, in ONE query finding out whether there is anything to do.
  const full = !!(await db
    .prepare(`INSERT INTO email_send_hours (hour, n, opened) VALUES (?, 0, 1) ON CONFLICT(hour) DO UPDATE SET opened = 1 WHERE opened = 0 RETURNING hour`)
    .bind(hour)
    .first());
  if (!full) {
    // Rows of a held campaign (lib/campaign-stall.ts) don't count: they wait for the client. Without migration 0121
    // (no held_at) the plain check, as before.
    const hourRow = (heldAware: boolean) =>
      db
        .prepare(
          `SELECT cap, day_cap, paused, EXISTS (SELECT 1 FROM email_sends WHERE status = 'queued'${heldAware ? ` AND campaign_id NOT IN (SELECT id FROM email_campaigns WHERE held_at IS NOT NULL)` : ''}) AS queued FROM email_send_hours WHERE hour = ?`
        )
        .bind(hour)
        .first<{ cap: number | null; day_cap: number | null; paused: number; queued: number }>();
    const h = await hourRow(true).catch(() => hourRow(false));
    if (!h || h.cap === null) return { ran: false, locks: [], wait: 'closed' };
    if (h.paused) return { ran: false, locks: [], wait: 'paused' };
    if (!h.queued) return { ran: false, locks: [], wait: 'idle' };
    return sendQueued(db, env, now, { origin, sender, key, cap: h.cap, dayCap: h.day_cap, full: false, current });
  }
  // The one network call, only once everything local passes. An answer this Worker has held for more than
  // FLAGS_STALE_MS (publiSH unreachable since) counts as none: the add-on may have been switched off.
  let flags: MarketingFlags | null = null;
  // Whether THIS run got a fresh answer from publiSH (not one held from earlier, not the empty one with no key): only a
  // fresh, checked answer can say anything about the client (lib/campaign-stall.ts).
  let fresh = false;
  {
    try {
      if (deps.flags) {
        flags = await deps.flags(now);
        // Tests: an answer given with flagsAt stands for one held from earlier, never fresh.
        fresh = deps.flagsAt === undefined;
        if (deps.flagsAt !== undefined && now.getTime() - deps.flagsAt > FLAGS_STALE_MS) flags = null;
      } else {
        const before = flagsAnswerCount();
        flags = await fetchOwnFlags({ key: ownReportKey(env), siteKey: site().key, base: typeof env.TRIAL_STATUS_URL === 'string' ? env.TRIAL_STATUS_URL : undefined, fresh: true });
        fresh = flagsAnswerCount() > before;
        if (Date.now() - flagsAnsweredAt() > FLAGS_STALE_MS) flags = null;
      }
    } catch {
      flags = null;
    }
    facts.addon = ADD_ON_READY.newsletters && !!flags?.addons.includes('newsletters');
    // The records checked are for exactly the domain this site sends From.
    facts.records = !!flags?.mailReady && domainOf((sender?.from ?? site().emailFrom).email) === flags.mailReady;
    facts.paused = !!flags?.mailClosed;
    facts.unchecked = !!flags?.mailUnchecked;
    // Only a REAL answer says anything about the client (lib/campaign-stall.ts): the site not open, or the add-on off
    // while it is for sale. No answer, one held from earlier, or one where publiSH couldn't check (mailUnchecked) is
    // unknown: the client lock is neither recorded nor cleared.
    if (flags && fresh && !flags.mailUnchecked) {
      const clientLocked = !!flags.mailClosed || (ADD_ON_READY.newsletters && !flags.addons.includes('newsletters'));
      const since = await noteClientLock(db, now, clientLocked);
      // Two days of that: the people started campaigns hadn't reached are dropped, each campaign finished with a line.
      if (clientLocked) await dropForClientLock(db, now, since);
    }
  }
  const locks = locksFrom(facts);
  if (locks.length) {
    // No answer from publiSH (the ask failed, or the answer is too old): the hour isn't claimed after all, so the next
    // 5-minute run asks again (review #83). A real answer that locks (the add-on off, the records not green) keeps it.
    // A board that couldn't check (mailUnchecked) is the same: asked again at the next run.
    if (!flags || facts.unchecked) await db.prepare(`UPDATE email_send_hours SET opened = 0 WHERE hour = ? AND cap IS NULL`).bind(hour).run();
    return { ran: false, locks };
  }
  // An answer not stamped for this hour (one held from the hour before, or a fallback after a failed ask) gives no share
  // to record: the hour isn't claimed after all, so the next 5-minute run asks again (review #80). A current answer
  // whose share really is 0 is recorded as 0.
  if (flags?.mailHourFor !== hour) {
    await db.prepare(`UPDATE email_send_hours SET opened = 0 WHERE hour = ? AND cap IS NULL`).bind(hour).run();
    return { ran: false, locks: [], wait: 'stale' };
  }
  // The hour is open: its later runs send under this cap and this site's share of the day. The board always sends both
  // with a green domain; one missing is never read as a default (review #80): it means nothing to send this hour.
  // The cap is the full run's for the whole hour: a lowered budget applies from the next hour (the mail server's own
  // per-IP caps hold anything beyond meanwhile). Each share counts only for the hour and day the board stamped it for:
  // an answer held from an earlier hour or day (up to FLAGS_STALE_MS) can't carry its share over.
  const cap = flags?.mailHourFor === hour ? (flags.mailCap ?? 0) : 0;
  const dayCap = flags?.mailDayFor === hour.slice(0, 10) ? (flags.mailDay ?? 0) : 0;
  await db.prepare(`UPDATE email_send_hours SET cap = ?, day_cap = ? WHERE hour = ?`).bind(cap, dayCap, hour).run();
  // Before anything starts or sends: a started campaign that couldn't send for two days, for a reason that isn't the
  // client's (no share, publiSH not answering, the records), is held for the client to choose (lib/campaign-stall.ts).
  // This run counts as one that could send only with a share above 0 this hour and today.
  await holdStalled(db, now, cap > 0 && dayCap > 0);
  return sendQueued(db, env, now, { origin, sender, key, cap, dayCap, full: true, current });
}

/** The run's work once every lock passed: on the hour's full run, the poll and the starts first; then sending. */
async function sendQueued(
  db: D1Database,
  env: RunEnv,
  now: Date,
  o: { origin: string; sender: CampaignSender; key: string; cap: number; dayCap: number | null; full: boolean; current: () => Date }
): Promise<RunResult> {
  const { origin, key, cap, dayCap, full } = o;
  const day = hour0(now);
  const send = guarded(o.sender);
  const tz = siteTimeZone();
  const nowSql = toSql(now);
  const hour = hourKey(now);
  const out = { ran: true as const, full, started: 0, sent: 0, skipped: 0, failed: 0, requeued: 0, finished: 0, bounced: 0, complained: 0, inboxDeferred: 0, inboxMarkFailed: 0, autoStarted: 0 };
  let ops = MAX_OPS;
  // Bounces and complaints first (lib/campaign-bounces.ts), so this hour's sends already skip them. Charged to the budget.
  // Once an hour, on the full run.
  if (full && send.mailbox) {
    // Charged up front at its bound, so a poll that throws midway is still paid for.
    ops -= POLL_OPS_BOUND;
    try {
      const polled = await pollBounces(db, send.mailbox, key, MAX_BOUNCES_PER_RUN, now.getTime());
      out.bounced = polled.bounced;
      out.complained = polled.complained;
      out.inboxMarkFailed = polled.markFailed;
      out.inboxDeferred = polled.deferred;
    } catch {
      // A failed poll never stops sending; the messages are read again next hour.
    }
  }
  const from = send.from ?? { ...site().emailFrom };
  const replyTo = isPlainAddress(LEGAL.supportEmail) ? LEGAL.supportEmail.toLowerCase() : undefined;

  if (full) {
    out.started = await startDue(db, now, tz);
    // Automatic emails due now (step 4, lib/campaign-auto.ts): their runs started, bounded and charged up front.
    ops -= AUTO_OPS_BOUND;
    try {
      out.autoStarted = (await startDueAutomatics(db, now, LATE_HOURS, MAX_TRIGGERS_PER_RUN, !!site().classes)).started;
    } catch {
      // Read again next hour.
    }
  }
  let sends = Math.min(cap, PER_RUN);
  let stop = false;
  const lateSql = toSql(new Date(now.getTime() - LATE_HOURS * 3_600_000));

  /** Cards, read once per distinct content in this run, their cost charged before they are read; null: no room. */
  const cardCache = new Map<string, { blocks: Block[]; cards: Awaited<ReturnType<typeof cardsFor>> }>();
  async function content(blocksJson: string) {
    const hit = cardCache.get(blocksJson);
    if (hit) return hit;
    const blocks = storedBlocks(blocksJson, origin!);
    const slugs = (t: 'product' | 'class') => new Set(blocks.filter((b) => b.type === t).map((b) => (b as { slug: string }).slug)).size;
    const cardCost = slugs('product') * PIECE_CARD_OPS + slugs('class') * CLASS_CARD_OPS;
    if (ops - cardCost < 4) return null;
    ops -= cardCost;
    const made = { blocks, cards: await cardsFor(db, blocks) };
    cardCache.set(blocksJson, made);
    return made;
  }

  /**
   * One send: a slot in the hour's cap, the claim (with `also`, extra conditions), the sender, the outcome. 'stop' ends
   * the run's sending for this hour. `same` tracks identical refusals in a row for this source.
   */
  async function sendRow(
    row: { id: number; email: string },
    c: { id: number; subject: string; preheader: string },
    made: { blocks: Block[]; cards: Awaited<ReturnType<typeof cardsFor>> },
    same: { error: string; n: number },
    also: { sql: string; args: unknown[] } = { sql: '', args: [] }
  ): Promise<'ok' | 'stop'> {
    // The mail server's restart window came while the run went on: stop sending (nothing claimed).
    if (inRestart(o.current())) return 'stop';
    // 1. A slot in this hour's cap (every campaign together), and within this site's share of the UTC day (the hour
    //    rows of that day added up): only raised while there is room in both.
    const slot = await db
      .prepare(
        `INSERT INTO email_send_hours (hour, n) VALUES (?, 1) ON CONFLICT(hour) DO UPDATE SET n = n + 1
          WHERE n < ? AND (? IS NULL OR (SELECT COALESCE(SUM(d.n), 0) FROM email_send_hours d WHERE substr(d.hour, 1, 10) = ?) < ?)
          RETURNING n`
      )
      .bind(hour, cap, dayCap, day, dayCap)
      .first();
    ops--;
    if (!slot) return 'stop';
    // 2. The claim, right before sending: still queued, still confirmed on the list, and no suppression fingerprint
    //    of any kind. A fresh leave token, stored hashed.
    const hash = await fingerprint(row.email, key!);
    const token = newToken();
    const claimed = await db
      .prepare(
        `UPDATE email_sends SET status = 'sending', leave_hash = ?, sent_at = ?
          WHERE id = ? AND status = 'queued'
            AND EXISTS (SELECT 1 FROM newsletter_subscribers WHERE email = email_sends.email AND confirmed_at IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM email_suppressed WHERE email_hash = ?)${also.sql}
          RETURNING id`
      )
      .bind(await hashToken(token), nowSql, row.id, hash, ...also.args)
      .first();
    ops--;
    if (!claimed) {
      // Not sent: the slot goes back. Still queued means it failed a check (left, unconfirmed, suppressed, switched
      // off, too late): skipped.
      const [, skipped] = await db.batch([
        db.prepare(`UPDATE email_send_hours SET n = MAX(n - 1, 0) WHERE hour = ?`).bind(hour),
        db.prepare(`UPDATE email_sends SET status = 'skipped' WHERE id = ? AND status = 'queued' RETURNING id`).bind(row.id),
      ]);
      ops--;
      if ((skipped.results ?? []).length) out.skipped++;
      return 'ok';
    }
    sends--;
    const leaveUrl = `${origin}/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;
    const email = renderCampaign({ subject: c.subject, preheader: c.preheader, blocks: made.blocks }, { origin: origin!, siteName: site().name, ...made.cards, leaveUrl });
    let outcome: Awaited<ReturnType<CampaignSender['send']>>;
    try {
      outcome = await send.send({
        to: row.email,
        from,
        // Its keyed Message-ID names this send when a bounce or complaint returns it; replies go to the site's support address.
        messageId: await sendMessageId(key!, row.id, c.id, from.email),
        ...(replyTo ? { replyTo } : {}),
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: { 'List-Unsubscribe': `<${leaveUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.name : 'error' };
    }
    ops -= 2;
    if (outcome.ok) {
      await db.batch([
        db.prepare(`UPDATE email_sends SET status = 'sent', error = NULL WHERE id = ?`).bind(row.id),
        db.prepare(`UPDATE email_campaigns SET sent_count = sent_count + 1, failing_since = NULL WHERE id = ?`).bind(c.id),
      ]);
      out.sent++;
      same.error = '';
      same.n = 0;
      return 'ok';
    }
    if (outcome.retryable) {
      // The server never took it: back in the queue, the slot given back, and no more tries this hour.
      await db.batch([
        db.prepare(`UPDATE email_sends SET status = 'queued', sent_at = NULL, leave_hash = 'queued:' || lower(hex(randomblob(16))) WHERE id = ? AND status = 'sending'`).bind(row.id),
        db.prepare(`UPDATE email_send_hours SET n = MAX(n - 1, 0) WHERE hour = ?`).bind(hour),
        db.prepare(`UPDATE email_campaigns SET failing_since = COALESCE(failing_since, ?) WHERE id = ?`).bind(nowSql, c.id),
        // If another run marked the campaign done meanwhile, it isn't: it has a queued address again.
        db.prepare(`UPDATE email_campaigns SET status = 'sending', sent_at = NULL WHERE id = ? AND status = 'sent'`).bind(c.id),
        // And the rest of the hour's runs leave the server alone: the next try is next hour.
        db.prepare(`UPDATE email_send_hours SET paused = 1 WHERE hour = ?`).bind(hour),
      ]);
      out.requeued++;
      return 'stop';
    }
    await db.prepare(`UPDATE email_sends SET status = 'failed', error = ? WHERE id = ?`).bind(outcome.error.slice(0, 200), row.id).run();
    out.failed++;
    // The same refusal again and again: the server is turning everything away. Stop for this hour (the 24-hour rule
    // then applies) rather than burn through the list.
    if (outcome.error === same.error) same.n++;
    else {
      same.error = outcome.error;
      same.n = 1;
    }
    if (same.n >= SAME_FAILURE_STOP) {
      await db.batch([
        db.prepare(`UPDATE email_campaigns SET failing_since = COALESCE(failing_since, ?) WHERE id = ?`).bind(nowSql, c.id),
        db.prepare(`UPDATE email_send_hours SET paused = 1 WHERE hour = ?`).bind(hour),
      ]);
      return 'stop';
    }
    return 'ok';
  }

  // Automatic emails first (welcomes under their template, thank-yous and follow-ups in their own runs), in one query
  // across all of them, not limited by the campaign count. Rows no longer worth sending (switched off, queued before
  // the last switch-on, or past the late limit: e.g. welcomes queued while sending was locked) are skipped first in ONE
  // statement, so they never cost a slot and a claim each. Each send is claimed only while still FRESH and its trigger
  // still true (the order paid, the booking booked).
  if (sends > 0 && ops >= 7) {
    const stale = await db
      .prepare(
        `UPDATE email_sends SET status = 'skipped'
          WHERE status = 'queued' AND campaign_id IN (SELECT id FROM email_campaigns WHERE kind != 'campaign') AND NOT ${FRESH('email_sends')}`
      )
      .bind(lateSql)
      .run();
    ops--;
    out.skipped += stale.meta?.changes ?? 0;
    const autos =
      (
        await db
          .prepare(
            `SELECT s.id AS id, s.email AS email, s.campaign_id AS campaign_id, c.subject AS subject, c.preheader AS preheader,
                    c.blocks_json AS blocks_json, c.kind AS kind, c.trigger_key AS trigger_key
               FROM email_sends s JOIN email_campaigns c ON c.id = s.campaign_id
              WHERE c.kind != 'campaign' AND s.status = 'queued' AND (c.parent_id IS NULL OR c.status = 'sending') AND ${FRESH('s')}
              ORDER BY s.id LIMIT ?`
          )
          .bind(lateSql, Math.min(sends, Math.floor(ops / 4)))
          .all<{ id: number; email: string; campaign_id: number; subject: string; preheader: string; blocks_json: string; kind: string; trigger_key: string | null }>()
      ).results ?? [];
    ops--;
    const same = { error: '', n: 0 };
    for (const r of autos) {
      if (stop || sends <= 0 || ops < 4) break;
      const made = await content(r.blocks_json);
      if (!made) continue;
      const due = stillDue(r.kind, r.trigger_key);
      const res = await sendRow(r, { id: r.campaign_id, subject: r.subject, preheader: r.preheader }, made, same, {
        sql: `\n            AND ${FRESH('email_sends')}${due.sql}`,
        args: [lateSql, ...due.args],
      });
      if (res === 'stop') stop = true;
    }
  }

  // Then campaigns: a bounded number per run (see LIMITS above).
  // A held campaign (lib/campaign-stall.ts) waits for the client's choice: left out here, so it never takes a place
  // from one that can send. Without migration 0121 (no held_at) every running campaign, as before.
  const runningSql = (heldAware: boolean) => `SELECT * FROM email_campaigns WHERE kind = 'campaign' AND status = 'sending'${heldAware ? ' AND held_at IS NULL' : ''} ORDER BY send_at, id LIMIT ?`;
  const running =
    (
      await db
        .prepare(runningSql(true))
        .bind(MAX_CAMPAIGNS_PER_RUN)
        .all<CampaignRow>()
        .catch(() => db.prepare(runningSql(false)).bind(MAX_CAMPAIGNS_PER_RUN).all<CampaignRow>())
    ).results ?? [];
  for (const c of running) {
    if (stop || sends <= 0 || ops < 6) break;
    const queued = (await db.prepare(`SELECT id, email FROM email_sends WHERE campaign_id = ? AND status = 'queued' ORDER BY id LIMIT ?`).bind(c.id, Math.min(sends, Math.floor(ops / 4))).all<{ id: number; email: string }>()).results ?? [];
    ops--;
    if (!queued.length) continue;
    // The cards' cost is charged BEFORE they are looked up; a campaign whose cards would leave too little for a send
    // waits for the next hour.
    const made = await content(c.blocks_json);
    if (!made) continue;
    const same = { error: '', n: 0 };
    for (const row of queued) {
      if (sends <= 0 || ops < 4) break;
      if ((await sendRow(row, c, made, same)) === 'stop') {
        stop = true;
        break;
      }
    }
  }

  // A day of the server refusing everything: the run stops with one plain line. Its queued rows stay as they are.
  await db
    .prepare(`UPDATE email_campaigns SET status = 'failed', fail_note = ? WHERE status = 'sending' AND failing_since IS NOT NULL AND failing_since <= ?`)
    .bind(FAILED_NOTE, toSql(new Date(now.getTime() - FAIL_AFTER_HOURS * 3_600_000)))
    .run();
  // (A held campaign never sends, so it never fails that way: choosing "Send the rest" clears its failing_since.)
  // Runs that were started (their queue built in the same batch) with nothing left in the queue are done, in one statement.
  // A held campaign that finishes this way never sent its rest: they went while it waited for the client (the 90-day
  // aging skips them, or everyone left). It says so (HELD_GONE_NOTE) and its hold goes, so it isn't shown as waiting.
  // Without migration 0121 (no held_at) the plain update, as before.
  const doneSql = (heldAware: boolean) =>
    `UPDATE email_campaigns SET status = 'sent', sent_at = ?,
            fail_note = CASE${heldAware ? ' WHEN held_at IS NOT NULL THEN ?4' : ''} WHEN audience IS NOT NULL AND NOT EXISTS (SELECT 1 FROM email_sends s WHERE s.campaign_id = email_campaigns.id) THEN ?2 ELSE fail_note END${heldAware ? ', held_at = NULL' : ''}
      WHERE status = 'sending' AND started_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM email_sends s WHERE s.campaign_id = email_campaigns.id AND s.status = 'queued')
        AND NOT EXISTS (SELECT 1 FROM email_sends s WHERE s.campaign_id = email_campaigns.id AND s.status = 'sending' AND s.sent_at > ?3)
      RETURNING id`;
  const graceSql = toSql(new Date(now.getTime() - IN_FLIGHT_GRACE_MS));
  const done = await db
    .prepare(doneSql(true))
    .bind(nowSql, NOBODY_NOTE, graceSql, HELD_GONE_NOTE)
    .all()
    .catch(() => db.prepare(doneSql(false)).bind(nowSql, NOBODY_NOTE, graceSql).all());
  out.finished = (done.results ?? []).length;
  await db.prepare(`DELETE FROM email_send_hours WHERE hour < ?`).bind(hourKey(new Date(now.getTime() - 48 * 3_600_000))).run();
  return out;
}
