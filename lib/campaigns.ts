// Email campaigns, step 2: Admin → Email (migration 0088). The list's numbers, campaign drafts, previews, the test
// send, and the locks that keep anything from being sent where it must not be. Nothing is sent to the list yet: the
// batch, the schedule and the cron are step 3, the real sender step 5 (lib/campaign-sender.ts).
//
// LOCKS (campaignLocks): each with one plain line, enforced by the routes, not only shown on the page.
// - a client's preview or a free trial (isOpenPreview covers both), and publiSH's own site;
// - no "Email newsletters" add-on, read from the board over the site's signed request (lib/marketing-todo.ts ownFlags):
//   a site without REPORT_KEY can never open this lock;
// - the domain's sending records not all in DNS for the From domain (the board's answer, lib/site-mail.ts);
// - no postal address in the site's details (the same check the email footer makes, hasMailingAddress);
// - no sender configured (all of step 2). This one also stands in for "the add-on server's domain records are all
//   green", which a client site cannot see yet (0667b160's question 4); it becomes its own lock with the sender.
// Drafts can be written, previewed and deleted while locked: they are the client's own words, and nothing leaves.
//
// THE TEST SEND goes only to the signed-in admin's own address, read from admin_users by the session's id (never a
// typed address), at most TEST_PER_DAY a day per site. Each attempt is counted in email_log (kind campaign_test, kept
// 90 days) by one atomic insert BEFORE sending, so a failing sender can't be retried without end; any database
// error refuses. A test send writes no email_sends row and mints no leave token.
import { site, siteTimeZone } from './site';
import { LEGAL } from './legal';
import { isOpenPreview } from './preview';
import { publicUrl } from './email/send';
import { hasMailingAddress } from './email/templates/_layout';
import { ownFlags } from './marketing-todo';
import { ADD_ON_READY } from './hosting-plans';
import { campaignSender, domainOf, guarded } from './campaign-sender';
import { suppressionKey } from './email-suppression';
import { cardsFor } from './campaign-cards';
import { locksFrom, LOCK_LINES, type Lock } from './campaign-locks';
import { checkDraft, renderCampaign, storedBlocks, type Block, type Draft } from './campaign-blocks';
import { checkSchedule, type Repeat, type ScheduleInput } from './campaign-schedule';
import { toSql } from './zoned-time';
import { AUTO_KINDS, DEFAULT_DAYS, isAutoKind, MAX_DAYS, MIN_DAYS, starterDraft, type AutoKind } from './campaign-auto';
import { audienceCondition, audienceKey, audienceSet, parseAudience } from './contact-groups';
import { offeredGroups } from './contact-tags';

export { cardOptions, cardsFor, type CardOption } from './campaign-cards';
export { LOCK_LINES, type Lock, type LockId } from './campaign-locks';

export const TEST_PER_DAY = 10;

/** One plain email address: letters, digits and . _ % + - before the @, a dotted domain after it. */
export const isPlainAddress = (s: string) => s.length <= 254 && /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s);

/**
 * Every lock that applies now (lib/campaign-locks.ts: the same rules the hourly run applies). Empty: sending is allowed.
 * The add-on counts only while it is for sale (ADD_ON_READY.newsletters), whatever an older board row says.
 */
export async function campaignLocks(): Promise<Lock[]> {
  let addon = false;
  let records = false;
  let paused = false;
  let unchecked = false;
  try {
    const f = await ownFlags();
    addon = ADD_ON_READY.newsletters && f.addons.includes('newsletters');
    // The From this site sends as: the sender's, as the hourly run uses it (lib/campaign-run.ts).
    const from = (campaignSender(undefined, undefined, site().name)?.from ?? site().emailFrom).email;
    records = !!f.mailReady && !!from && domainOf(from) === f.mailReady;
    paused = !!f.mailClosed;
    unchecked = !!f.mailUnchecked;
  } catch {
    addon = false;
  }
  return locksFrom({
    showcase: !!site().showcase,
    preview: isOpenPreview(),
    sender: !!campaignSender(undefined, undefined, site().name),
    key: !!(await suppressionKey().catch(() => null)),
    addon,
    records,
    paused,
    unchecked,
    address: hasMailingAddress(),
  });
}

// --- the list's numbers ---------------------------------------------------------------------------------------------

export interface ListNumbers {
  onList: number;
  joinedThisMonth: number;
  /** Left or removed this month, and not back since (confirming again deletes the fingerprint). */
  leftThisMonth: number;
}

/** This calendar month in UTC, as the monthly report counts it (lib/monthly-report.ts). */
function monthBounds(now: Date): { from: string; next: string } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const fmt = (d: Date) => d.toISOString().slice(0, 10) + ' 00:00:00';
  return { from: fmt(new Date(Date.UTC(y, m, 1))), next: fmt(new Date(Date.UTC(y, m + 1, 1))) };
}

export async function listNumbers(db: D1Database, now = new Date()): Promise<ListNumbers> {
  const { from, next } = monthBounds(now);
  const n = async (sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const [onList, joinedThisMonth, leftThisMonth] = await Promise.all([
    n('SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL'),
    n('SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE confirmed_at >= ? AND confirmed_at < ?', from, next),
    n(`SELECT COUNT(*) AS n FROM email_suppressed WHERE reason IN ('left', 'removed') AND at >= ? AND at < ?`, from, next),
  ]);
  return { onList, joinedThisMonth, leftThisMonth };
}

// --- campaigns ------------------------------------------------------------------------------------------------------

export type CampaignStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';

export interface Campaign {
  id: number;
  subject: string;
  preheader: string;
  blocks: Block[];
  status: CampaignStatus;
  updatedAt: string;
  sentAt: string | null;
  counts: { sent: number; bounced: number; left: number };
  /** When it goes (UTC, SQLite form), for a scheduled one or a run. */
  sendAt: string | null;
  /** "Every week" / "every month" for a repeating one (it stays scheduled; each occurrence is its own run). */
  repeat: Repeat;
  /** The repeating campaign this run was made from. */
  parentId: number | null;
  /** While sending: addresses done (sent, skipped or failed) of the run's total. */
  progress: { done: number; total: number } | null;
  /** Why a run stopped (failed), why a late one-off didn't go, or which repeat occurrence was skipped. */
  failNote: string | null;
  /** Sends that were handed over but never confirmed (the run stopped mid-send): never retried, so nobody gets two. */
  unconfirmed: number;
  /** 'campaign', or one of the automatic emails' templates (lib/campaign-auto.ts). */
  kind: 'campaign' | AutoKind;
  /**
   * Who it goes to (customer tools 2, lib/contact-groups.ts): null for the whole email list, 'group:<key>' or 'tag:<id>'
   * for the part of the list in that group or with that tag. Only confirmed list members are ever emailed.
   */
  audience: string | null;
  /**
   * Held: it stalled for two days for a reason that wasn't the client's (lib/campaign-stall.ts) and waits for them to
   * choose on Admin → Email: send the rest, or drop them. `waiting`: the people it hasn't reached yet.
   */
  held: boolean;
  waiting: number;
}

type Row = {
  id: number;
  subject: string;
  preheader: string;
  blocks_json: string;
  status: CampaignStatus;
  updated_at: string;
  sent_at: string | null;
  sent_count: number;
  bounced_count: number;
  left_count: number;
  send_at: string | null;
  repeat: Repeat | null;
  parent_id: number | null;
  fail_note: string | null;
  done?: number | null;
  total?: number | null;
  unconfirmed?: number | null;
  kind?: 'campaign' | AutoKind;
  audience?: string | null;
  /** From migration 0121; absent before it (then never held). */
  held_at?: string | null;
};

const origin = () => publicUrl().replace(/\/+$/, '');

const fromRow = (r: Row): Campaign => ({
  id: r.id,
  subject: r.subject,
  preheader: r.preheader,
  // Re-checked on every read: a block stored before a rule tightened is left out, never shown or sent.
  blocks: storedBlocks(r.blocks_json, origin()),
  status: r.status,
  updatedAt: r.updated_at,
  sentAt: r.sent_at,
  counts: { sent: r.sent_count, bounced: r.bounced_count, left: r.left_count },
  sendAt: r.send_at,
  repeat: r.repeat ?? 'none',
  parentId: r.parent_id,
  progress: r.status === 'sending' ? { done: r.done ?? 0, total: r.total ?? 0 } : null,
  failNote: r.fail_note,
  unconfirmed: r.unconfirmed ?? 0,
  kind: r.kind ?? 'campaign',
  audience: r.audience ?? null,
  // Only while still sending: a finished one is never shown as waiting.
  held: !!r.held_at && r.status === 'sending',
  waiting: Math.max(0, (r.total ?? 0) - (r.done ?? 0)),
});

const WITH_PROGRESS = `SELECT c.*,
  (SELECT COUNT(*) FROM email_sends s WHERE s.campaign_id = c.id AND s.status != 'queued') AS done,
  (SELECT COUNT(*) FROM email_sends s WHERE s.campaign_id = c.id) AS total,
  (SELECT COUNT(*) FROM email_sends s WHERE s.campaign_id = c.id AND s.status = 'sending' AND s.sent_at <= datetime('now', '-1 hour')) AS unconfirmed
  FROM email_campaigns c`;

export async function listCampaigns(db: D1Database): Promise<Campaign[]> {
  const r = await db.prepare(`${WITH_PROGRESS} WHERE c.kind = 'campaign' ORDER BY c.updated_at DESC, c.id DESC LIMIT 200`).all<Row>();
  return (r.results ?? []).map(fromRow);
}

export async function getCampaign(db: D1Database, id: number): Promise<Campaign | null> {
  const r = await db.prepare(`${WITH_PROGRESS} WHERE c.id = ? AND (c.kind = 'campaign' OR c.parent_id IS NULL)`).bind(id).first<Row>();
  return r ? fromRow(r) : null;
}

export type SaveResult = { ok: true; id: number } | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * A posted audience: null (or missing) for the whole list; otherwise a group, or a tag that exists. An error line for
 * anything else: never read as the whole list.
 */
export async function checkAudience(db: D1Database, raw: unknown): Promise<{ ok: true; value: string | null } | { ok: false; error: string }> {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const a = parseAudience(raw);
  if (!a) return { ok: false, error: 'Choose who gets it: your whole list, a group or a tag.' };
  // Only a group this site offers (buyers where it sells, class-goers where it runs classes).
  if (a.kind === 'group' && !offeredGroups().includes(a.key)) return { ok: false, error: 'This site doesn’t have that group. Choose who gets it again.' };
  if (a.kind === 'tag' && !(await db.prepare('SELECT 1 AS x FROM contact_tags WHERE id = ?').bind(a.id).first())) return { ok: false, error: 'That tag no longer exists. Choose who gets it again.' };
  return { ok: true, value: audienceKey(a) };
}

/** Creates a draft (no id) or changes one. Only a draft can change. An automatic email's template never has an audience. */
export async function saveDraft(db: D1Database, id: number | null, raw: unknown): Promise<SaveResult> {
  const d = checkDraft(raw, origin());
  if (!d.ok) return { ok: false, status: 400, error: d.error };
  const aud = await checkAudience(db, raw && typeof raw === 'object' ? (raw as { audience?: unknown }).audience : undefined);
  if (!aud.ok) return { ok: false, status: 400, error: aud.error };
  const json = JSON.stringify(d.value.blocks);
  if (id === null) {
    const row = await db
      .prepare(`INSERT INTO email_campaigns (kind, subject, preheader, blocks_json, audience) VALUES ('campaign', ?, ?, ?, ?) RETURNING id`)
      .bind(d.value.subject, d.value.preheader, json, aud.value)
      .first<{ id: number }>();
    return row ? { ok: true, id: row.id } : { ok: false, status: 409, error: 'The draft wasn’t saved. Please try again.' };
  }
  const row = await db
    // A campaign draft, or an automatic email's template (its runs copy it, so a change never touches one sending).
    .prepare(
      `UPDATE email_campaigns SET subject = ?, preheader = ?, blocks_json = ?, audience = CASE WHEN kind = 'campaign' THEN ? ELSE NULL END, updated_at = datetime('now')
        WHERE id = ? AND (kind = 'campaign' OR parent_id IS NULL) AND status = 'draft' RETURNING id`
    )
    .bind(d.value.subject, d.value.preheader, json, aud.value, id)
    .first<{ id: number }>();
  if (row) return { ok: true, id: row.id };
  return (await getCampaign(db, id)) ? { ok: false, status: 409, error: 'Only a draft can be changed.' } : { ok: false, status: 404, error: 'No such campaign.' };
}

/** Deletes a draft. True when one was deleted. */
export async function deleteDraft(db: D1Database, id: number): Promise<boolean> {
  const r = await db.prepare(`DELETE FROM email_campaigns WHERE id = ? AND kind = 'campaign' AND status = 'draft'`).bind(id).run();
  return (r.meta?.changes ?? 0) > 0;
}

// --- scheduling (step 3) --------------------------------------------------------------------------------------------

export type ScheduleResult = { ok: true; sendAt: string } | { ok: false; status: 400 | 404 | 409; error: string; locks?: Lock[] };

/**
 * A draft goes out: now (the next hourly run) or at a whole hour on the site's clock, optionally repeating every week or
 * month. Every lock is checked here and again by the hourly run. Only a draft with a subject and something in it.
 */
export async function scheduleCampaign(db: D1Database, id: number, input: ScheduleInput, now = new Date()): Promise<ScheduleResult> {
  const c = await getCampaign(db, id);
  if (!c) return { ok: false, status: 404, error: 'No such campaign.' };
  // An automatic email's template is never scheduled (it goes by itself), whatever the locks say.
  if (c.status !== 'draft' || c.kind !== 'campaign') return { ok: false, status: 409, error: 'Only a draft can be scheduled.' };
  // Who it goes to must still resolve (a deleted tag doesn't): never the whole list instead. Checked before the locks: it
  // is about the email itself, like a missing subject.
  if (!(await audienceCondition(db, c.audience, now))) return { ok: false, status: 409, error: 'The tag this email was for was deleted. Choose who gets it again.' };
  const locks = await campaignLocks();
  if (locks.length) return { ok: false, status: 409, error: locks[0].line, locks };
  if (!c.subject) return { ok: false, status: 409, error: 'Give the email a subject first.' };
  if (!c.blocks.length) return { ok: false, status: 409, error: 'Add something to the email first.' };
  const s = checkSchedule(input, siteTimeZone(), now);
  if (!s.ok) return { ok: false, status: 400, error: s.error };
  const sendAt = toSql(s.value.sendAt);
  const row = await db
    .prepare(
      `UPDATE email_campaigns SET status = 'scheduled', send_at = ?, local_at = ?, repeat = ?, runs = 0, failing_since = NULL, fail_note = NULL, updated_at = datetime('now')
        WHERE id = ? AND kind = 'campaign' AND status = 'draft' RETURNING id`
    )
    .bind(sendAt, s.value.localAt, s.value.repeat, id)
    .first();
  return row ? { ok: true, sendAt } : { ok: false, status: 409, error: 'Only a draft can be scheduled.' };
}

/**
 * Back to a draft, before it starts: a scheduled one-off, or a repeating one (no more runs; runs already made carry on).
 * Once a run is sending it can't be called back.
 */
export async function cancelSchedule(db: D1Database, id: number): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE email_campaigns SET status = 'draft', send_at = NULL, local_at = NULL, repeat = 'none', runs = 0, updated_at = datetime('now') WHERE id = ? AND kind = 'campaign' AND status = 'scheduled' RETURNING id`)
    .bind(id)
    .first();
  return !!r;
}

/**
 * How many people an audience reaches now: `onList`, confirmed on the email list and in it (who would get it), and
 * `inGroup`, everyone in the group or with the tag, on the list or not. Null when the audience doesn't resolve.
 */
export async function audienceCount(db: D1Database, audience: string | null, now = new Date()): Promise<{ onList: number; inGroup: number } | null> {
  const cond = await audienceCondition(db, audience, now);
  if (!cond) return null;
  // Who would really get it: a confirmed address with no suppression fingerprint (email_hash is set on confirming, 0097).
  const onList = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM email_suppressed x WHERE x.email_hash = newsletter_subscribers.email_hash)${cond.sql}`
    )
    .bind(...cond.args)
    .first<{ n: number }>();
  const set = audience === null ? null : await audienceSet(db, audience, now);
  if (!set) return { onList: onList?.n ?? 0, inGroup: onList?.n ?? 0 };
  const all = await db.prepare(`SELECT COUNT(DISTINCT email) AS n FROM (${set.sql})`).bind(...set.args).first<{ n: number }>();
  return { onList: onList?.n ?? 0, inGroup: all?.n ?? 0 };
}

// --- automatic emails (step 4) ---------------------------------------------------------------------------------------

export interface Automatic {
  kind: AutoKind;
  id: number;
  on: boolean;
  /** The thank-you's delay after an order, in days (1 to 14). */
  days: number;
  subject: string;
  /** Sent so far, all its runs together. */
  sent: number;
}

/** Which automatic emails this site offers: the welcome always; the thank-you where buyers order; the follow-up with classes. */
export function automaticKinds(): AutoKind[] {
  return AUTO_KINDS.filter((k) => (k === 'class_followup' ? !!site().classes : k === 'order_thanks' ? !site().noShop : true));
}

/** Makes the starter drafts the first time (each once: one template per kind), off. */
export async function ensureAutomatics(db: D1Database): Promise<void> {
  const name = site().name;
  await db.batch(
    AUTO_KINDS.map((kind) => {
      const d = starterDraft(kind, name);
      return db
        .prepare(`INSERT OR IGNORE INTO email_campaigns (kind, subject, preheader, blocks_json, status, auto_on, auto_days) VALUES (?, ?, ?, ?, 'draft', 0, ?)`)
        .bind(kind, d.subject, d.preheader, JSON.stringify(d.blocks), DEFAULT_DAYS);
    })
  );
}

export async function listAutomatics(db: D1Database): Promise<Automatic[]> {
  await ensureAutomatics(db).catch(() => {});
  const r = await db
    .prepare(
      `SELECT t.id, t.kind, t.auto_on, t.auto_days, t.subject,
              t.sent_count + COALESCE((SELECT SUM(c.sent_count) FROM email_campaigns c WHERE c.parent_id = t.id), 0) AS sent
         FROM email_campaigns t WHERE t.parent_id IS NULL AND t.kind != 'campaign'`
    )
    .all<{ id: number; kind: AutoKind; auto_on: number; auto_days: number; subject: string; sent: number }>();
  const offered = automaticKinds();
  return (r.results ?? [])
    .filter((x) => offered.includes(x.kind))
    .sort((a, b) => AUTO_KINDS.indexOf(a.kind) - AUTO_KINDS.indexOf(b.kind))
    .map((x) => ({ kind: x.kind, id: x.id, on: !!x.auto_on, days: x.auto_days, subject: x.subject, sent: x.sent ?? 0 }));
}

/**
 * Switches an automatic email on or off, and sets the thank-you's delay. Switching on is allowed while sending is
 * locked (nothing goes until it opens); from the moment it is switched on, never for anything due before.
 */
export async function setAutomatic(db: D1Database, input: { kind?: unknown; on?: unknown; days?: unknown }): Promise<{ ok: true } | { ok: false; status: 400 | 404; error: string }> {
  if (!isAutoKind(input.kind) || !automaticKinds().includes(input.kind)) return { ok: false, status: 404, error: 'No such automatic email.' };
  if (typeof input.on !== 'boolean') return { ok: false, status: 400, error: 'Say whether it is on.' };
  const days = input.days === undefined ? null : input.days;
  if (days !== null && !(typeof days === 'number' && Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS)) return { ok: false, status: 400, error: `Choose ${MIN_DAYS} to ${MAX_DAYS} days.` };
  await ensureAutomatics(db);
  await db
    .prepare(
      `UPDATE email_campaigns SET auto_on = ?, auto_on_at = CASE WHEN ? = 1 AND auto_on = 0 THEN datetime('now') WHEN ? = 1 THEN auto_on_at ELSE NULL END,
              auto_days = COALESCE(?, auto_days), updated_at = datetime('now')
        WHERE kind = ? AND parent_id IS NULL`
    )
    .bind(input.on ? 1 : 0, input.on ? 1 : 0, input.on ? 1 : 0, days, input.kind)
    .run();
  return { ok: true };
}

// --- making the email -----------------------------------------------------------------------------------------------

/**
 * What the editor shows: the email made from a draft (saved or not), with a stand-in leave link. `viewOrigin` is the
 * admin page's own origin: the preview frame may load pictures only from there (img-src 'self'), and a site with its
 * own domain keeps its admin on the lefthanddev address. The real email uses the public address.
 */
export async function previewEmail(db: D1Database, draft: Draft, viewOrigin = origin()): Promise<{ subject: string; html: string; text: string }> {
  return renderCampaign(draft, {
    origin: viewOrigin,
    siteName: site().name,
    ...(await cardsFor(db, draft.blocks)),
    leaveUrl: '#',
    leaveNote: 'Leave the list (the link works in the real email).',
  });
}

export type TestResult =
  | { ok: true; to: string }
  | { ok: false; status: 404 | 409 | 429 | 502 | 503; error: string; locks?: Lock[] };

/**
 * Sends one campaign to the signed-in admin only. `adminId` is the session's admin id; the address is read from
 * admin_users, never taken from the request.
 */
export async function sendTest(db: D1Database, campaignId: number, adminId: number): Promise<TestResult> {
  const locks = await campaignLocks();
  if (locks.length) return { ok: false, status: 409, error: locks[0].line, locks };
  const configured = campaignSender(undefined, undefined, site().name);
  if (!configured) return { ok: false, status: 409, error: LOCK_LINES.sender };
  const sender = guarded(configured);
  const c = await getCampaign(db, campaignId);
  if (!c) return { ok: false, status: 404, error: 'No such campaign.' };
  if (!c.subject) return { ok: false, status: 409, error: 'Give the email a subject first.' };
  if (!c.blocks.length) return { ok: false, status: 409, error: 'Add something to the email first.' };
  const admin = Number.isInteger(adminId) && adminId > 0 ? await db.prepare('SELECT email FROM admin_users WHERE id = ?').bind(adminId).first<{ email: string }>().catch(() => null) : null;
  const to = admin?.email?.trim().toLowerCase() ?? '';
  // One plain address, or nothing is sent (it becomes a mail header).
  if (!isPlainAddress(to)) return { ok: false, status: 409, error: 'Your admin account has no email address the test can go to.' };

  // The day's slot, taken before sending. Any error: refuse (never send uncounted).
  let slot: { id: number } | null = null;
  try {
    slot = await db
      .prepare(
        `INSERT INTO email_log (kind, to_email, success, error) SELECT 'campaign_test', ?, 0, 'sending'
          WHERE (SELECT COUNT(*) FROM email_log WHERE kind = 'campaign_test' AND created_at >= datetime('now', '-1 day')) < ?
          RETURNING id`
      )
      .bind(to, TEST_PER_DAY)
      .first<{ id: number }>();
  } catch {
    return { ok: false, status: 503, error: 'The test wasn’t sent. Please try again in a few minutes.' };
  }
  if (!slot) return { ok: false, status: 429, error: `That’s ${TEST_PER_DAY} test emails today. Try again tomorrow.` };

  const email = renderCampaign(c, {
    origin: origin(),
    siteName: site().name,
    ...(await cardsFor(db, c.blocks)),
    leaveUrl: '#',
    leaveNote: 'This is a test: the leave link works in the real email.',
  });
  let outcome: Awaited<ReturnType<typeof sender.send>>;
  try {
    // The sending account's From and no keyed Message-ID (the server makes one), so a bounce about a test never touches a send row.
    const from = sender.from ?? { ...site().emailFrom };
    const replyTo = isPlainAddress(LEGAL.supportEmail) ? LEGAL.supportEmail.toLowerCase() : undefined;
    outcome = await sender.send({ to, from, subject: `[Test] ${email.subject}`, html: email.html, text: email.text, headers: {}, ...(replyTo ? { replyTo } : {}) });
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.name : 'error' };
  }
  await db
    .prepare('UPDATE email_log SET success = ?, error = ? WHERE id = ?')
    .bind(outcome.ok ? 1 : 0, outcome.ok ? null : outcome.error.slice(0, 200), slot.id)
    .run()
    .catch(() => {});
  return outcome.ok ? { ok: true, to } : { ok: false, status: 502, error: 'The mail server didn’t take the test. Please try again later.' };
}
