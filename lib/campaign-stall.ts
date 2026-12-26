// Email campaigns: a campaign stalled partway through (owner, 2026-12-13: "drop only if client paused"). Relative imports
// only: the Worker's scheduled run (lib/campaign-run.ts) uses this, and so does Admin → Email.
//
// - CLIENT-CAUSED: the board's real answer says the site isn't open (mailClosed: paused, taken down, a lapsed customer)
//   or the Email newsletters add-on is off. The first time such an answer is seen is recorded (email_send_state
//   client_lock_since) and the first answer without it clears it. Once it has lasted STALL_HOURS, the people a started
//   campaign hadn't reached are dropped ('skipped') and the campaign is finished with CLIENT_DROP_NOTE.
// - ANY OTHER CAUSE (publiSH not answering, no share of the budget, the records not green, a failed check): nothing is
//   dropped. A started campaign that couldn't send for STALL_HOURS is HELD (held_at): its unsent rows stay queued and
//   the run doesn't send them until the client chooses on Admin → Email: "Send the rest" (released: sends when sending
//   is possible, and isn't held again for another STALL_HOURS) or "Drop them". The choice, when and by whom, is kept.
// - "Couldn't send" is RECORDED, never inferred from sends (send rows are deleted when people leave or bounce): each full
//   run that could send (unlocked, a share above 0 this hour and today) stamps last_open_at; tracking starts with the
//   first run after migration 0121 (tracked_since), so nothing in flight then counts as stalled from before.
// - A database without migration 0121: every function here does nothing (as before: nothing held, nothing dropped).

/** How long a stall lasts before it counts (the run's LATE_HOURS: two days). */
export const STALL_HOURS = 48;

/** A campaign finished early because the client switched sending off for two days. */
export const clientDropNote = (n: number) =>
  `Your site was paused, or Email newsletters was switched off, for more than two days while this was going out, so the ${people(n)} it hadn’t reached yet didn’t get it.`;
/** A held campaign the client chose to drop the rest of. */
export const chosenDropNote = (n: number) => `You chose not to send the rest, so the ${people(n)} it hadn’t reached yet didn’t get it.`;
const people = (n: number) => (n === 1 ? 'one person' : `${n.toLocaleString('en-US')} people`);

const sql = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

type State = { client_lock_since: string | null; last_open_at: string | null; tracked_since: string | null };

/** The state row (made the first time), or null without migration 0121. */
async function state(db: D1Database, now: Date): Promise<State | null> {
  try {
    await db.prepare(`INSERT OR IGNORE INTO email_send_state (id, tracked_since) VALUES (1, ?)`).bind(sql(now)).run();
    return await db.prepare(`SELECT client_lock_since, last_open_at, tracked_since FROM email_send_state WHERE id = 1`).first<State>();
  } catch {
    return null;
  }
}

/**
 * After a REAL answer from the board (never a failed or stale ask: that is unknown, not the client): records since when
 * the client keeps sending off, or clears it. Returns that time (SQLite UTC form), or null.
 */
export async function noteClientLock(db: D1Database, now: Date, clientLocked: boolean): Promise<string | null> {
  if (!(await state(db, now))) return null;
  try {
    if (!clientLocked) {
      await db.prepare(`UPDATE email_send_state SET client_lock_since = NULL WHERE id = 1`).run();
      return null;
    }
    await db.prepare(`UPDATE email_send_state SET client_lock_since = COALESCE(client_lock_since, ?) WHERE id = 1`).bind(sql(now)).run();
    return (await db.prepare(`SELECT client_lock_since FROM email_send_state WHERE id = 1`).first<{ client_lock_since: string | null }>())?.client_lock_since ?? null;
  } catch {
    return null;
  }
}

/**
 * The client has kept sending off for STALL_HOURS: every started campaign with people still queued is finished now, the
 * queued rows skipped and the note written, in one batch per campaign. Returns how many rows were skipped.
 */
export async function dropForClientLock(db: D1Database, now: Date, since: string | null, limit = 5): Promise<number> {
  if (!since || since >= sql(new Date(now.getTime() - STALL_HOURS * 3_600_000))) return 0;
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT c.id AS id, (SELECT COUNT(*) FROM email_sends s WHERE s.campaign_id = c.id AND s.status = 'queued') AS n
               FROM email_campaigns c
              WHERE c.kind = 'campaign' AND c.status = 'sending' AND c.started_at IS NOT NULL AND c.started_at < ?
                AND EXISTS (SELECT 1 FROM email_sends s WHERE s.campaign_id = c.id AND s.status = 'queued')
              ORDER BY c.id LIMIT ?`
          )
          // Only campaigns started before the client switched sending off: those are the ones it interrupted.
          .bind(since, limit)
          .all<{ id: number; n: number }>()
      ).results ?? [];
    let dropped = 0;
    for (const r of rows) dropped += await finishEarly(db, now, r.id, r.n, clientDropNote(r.n));
    if (dropped) console.log('[campaigns] the client kept sending off for two days: dropped', dropped, 'unsent');
    return dropped;
  } catch {
    return 0;
  }
}

/** Skips a campaign's queued rows and finishes it with a note (one batch). Returns the rows skipped. */
async function finishEarly(db: D1Database, now: Date, id: number, n: number, note: string, extra?: D1PreparedStatement): Promise<number> {
  const [skipped] = await db.batch([
    db.prepare(`UPDATE email_sends SET status = 'skipped' WHERE campaign_id = ? AND status = 'queued'`).bind(id),
    db.prepare(`UPDATE email_campaigns SET status = 'sent', sent_at = ?, fail_note = ?, held_at = NULL WHERE id = ? AND status = 'sending'`).bind(sql(now), note, id),
    ...(extra ? [extra] : []),
  ]);
  return skipped.meta?.changes ?? n;
}

/**
 * On the hour's full run, before anything sends: holds every started campaign with people still queued that couldn't
 * send for STALL_HOURS. "Couldn't" means no full run could send since then (last_open_at, else since tracking began),
 * counted from when it started or was last released, whichever is later. Then, if this run can send, stamps it.
 * `canSend`: unlocked, with a share above 0 this hour and today. Returns how many were held.
 */
export async function holdStalled(db: D1Database, now: Date, canSend: boolean): Promise<number> {
  const s = await state(db, now);
  if (!s) return 0;
  const cutoff = sql(new Date(now.getTime() - STALL_HOURS * 3_600_000));
  let held = 0;
  try {
    // The last time sending was possible, from before this run (this run's own stamp comes after the check).
    const lastOpen = s.last_open_at ?? s.tracked_since ?? sql(now);
    if (lastOpen < cutoff) {
      const r = await db
        .prepare(
          `UPDATE email_campaigns SET held_at = ?
            WHERE kind = 'campaign' AND status = 'sending' AND held_at IS NULL AND started_at IS NOT NULL
              AND MAX(started_at, COALESCE(released_at, started_at)) < ?
              AND EXISTS (SELECT 1 FROM email_sends s WHERE s.campaign_id = email_campaigns.id AND s.status = 'queued')`
        )
        .bind(sql(now), cutoff)
        .run();
      held = r.meta?.changes ?? 0;
      if (held) console.log('[campaigns] held', held, 'stalled campaigns for the client to choose');
    }
    if (canSend) await db.prepare(`UPDATE email_send_state SET last_open_at = ? WHERE id = 1`).bind(sql(now)).run();
  } catch {
    return held;
  }
  return held;
}

export type HeldChoice = 'send' | 'drop';
export type ChoiceResult = { ok: true; dropped: number } | { ok: false; error: string };

/**
 * The client's choice for a held campaign (Admin → Email). Each is a compare-and-set on the hold, so a second click or a
 * campaign that isn't held changes nothing. Logged on the campaign: the choice, when, and the admin who made it.
 * - 'send': the hold goes; its queued rows send whenever sending is possible, and it isn't held again for STALL_HOURS.
 * - 'drop': its queued rows are skipped and it is finished with a plain line.
 */
export async function chooseHeld(db: D1Database, id: number, choice: HeldChoice, by: string, now = new Date()): Promise<ChoiceResult> {
  const who = by.slice(0, 200);
  try {
    if (choice === 'send') {
      const r = await db
        .prepare(
          // failing_since too: an old one would otherwise mark it failed at the next run while it waits for a share.
          `UPDATE email_campaigns SET held_at = NULL, released_at = ?, failing_since = NULL, held_choice = 'send', held_choice_at = ?, held_choice_by = ?
            WHERE id = ? AND kind = 'campaign' AND status = 'sending' AND held_at IS NOT NULL RETURNING id`
        )
        .bind(sql(now), sql(now), who, id)
        .first();
      if (!r) return { ok: false, error: 'That email isn’t waiting for a choice any more.' };
      console.log('[campaigns] held campaign', id, 'released: send the rest');
      return { ok: true, dropped: 0 };
    }
    const held = await db
      .prepare(`SELECT (SELECT COUNT(*) FROM email_sends s WHERE s.campaign_id = c.id AND s.status = 'queued') AS n FROM email_campaigns c WHERE c.id = ? AND c.kind = 'campaign' AND c.status = 'sending' AND c.held_at IS NOT NULL`)
      .bind(id)
      .first<{ n: number }>();
    if (!held) return { ok: false, error: 'That email isn’t waiting for a choice any more.' };
    // The choice is logged in the same batch, and only while it is still held (the finishing UPDATE checks 'sending').
    const [skipped, finished] = await db.batch([
      db.prepare(`UPDATE email_sends SET status = 'skipped' WHERE campaign_id = ? AND status = 'queued' AND EXISTS (SELECT 1 FROM email_campaigns WHERE id = ? AND held_at IS NOT NULL AND status = 'sending')`).bind(id, id),
      db
        .prepare(
          `UPDATE email_campaigns SET status = 'sent', sent_at = ?, fail_note = ?, held_at = NULL, held_choice = 'drop', held_choice_at = ?, held_choice_by = ?
            WHERE id = ? AND status = 'sending' AND held_at IS NOT NULL RETURNING id`
        )
        .bind(sql(now), chosenDropNote(held.n), sql(now), who, id),
    ]);
    if (!(finished.results ?? []).length) return { ok: false, error: 'That email isn’t waiting for a choice any more.' };
    const n = skipped.meta?.changes ?? held.n;
    console.log('[campaigns] held campaign', id, 'dropped the rest:', n);
    return { ok: true, dropped: n };
  } catch {
    return { ok: false, error: 'That couldn’t be saved just now. Please try again.' };
  }
}
