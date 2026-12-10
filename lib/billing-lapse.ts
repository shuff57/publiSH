// The daily check on publiSH's Worker (custom-worker.js scheduled(), showcase only) that carries a customer
// whose payment failed along the lapse clock (lib/billing.ts): paused once the 14 days' grace has run out,
// taken down once the hold after that has run out. It writes the ledger and nothing else: the site itself
// follows when it asks publiSH its status (lib/site-pause.ts), which only a site with BILLING = "live" does.
// Nothing is ever deleted, and paying again brings the site back (the webhook, lib/billing-events.ts).
//
// Runs in the Worker entry, outside Next.js: relative imports only, and it reads just the few columns it
// needs, so it carries none of the board's code into the Worker.
import { lapseChange } from './billing';

type Db = {
  prepare: (sql: string) => {
    bind: (...v: unknown[]) => { all: <T>() => Promise<{ results: T[] }>; run: () => Promise<unknown> };
  };
};

interface Row {
  site_key: string;
  status: string;
  billing: string;
  past_due_since: string | null;
  paused_at: string | null;
  stripe_subscription_id: string;
}

export interface LapseRun {
  paused: string[];
  takenDown: string[];
}

const changes = (res: unknown) => Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0);

/**
 * One pass. Safe to run any number of times (a second pass finds nothing left to do), and safe against the
 * webhook: each change is written only if the row is still exactly as it was read, so a payment that landed
 * a moment ago is never overwritten by a pause that was decided before it.
 */
export async function runLapseCheck(db: Db, now: Date = new Date()): Promise<LapseRun> {
  const done: LapseRun = { paused: [], takenDown: [] };
  let rows: Row[];
  try {
    // Only a customer with a subscription Stripe told us about, and only one in trouble. A table or column
    // that is not there yet (migrations not applied) reads as "nothing to do".
    rows = (
      await db
        .prepare("SELECT site_key, status, billing, past_due_since, paused_at, stripe_subscription_id FROM hosted_sites WHERE billing IN ('past_due', 'canceled') AND stripe_subscription_id != ''")
        .bind()
        .all<Row>()
    ).results;
  } catch (err) {
    console.error('[lapse] could not read the ledger; nothing changed', (err as { name?: string })?.name ?? 'error');
    return done;
  }
  for (const r of rows) {
    const patch = lapseChange({ status: r.status as never, billing: r.billing as never, pastDueSince: r.past_due_since, pausedAt: r.paused_at }, now);
    if (!patch.status) continue;
    try {
      const res = await db
        .prepare(
          // paused_at is only written when the patch carries one (a pause); a take-down keeps the date the pause began.
          // Every field the decision used is in the WHERE (IS, so NULL matches NULL): a payment that came in and
          // failed again since the read has restarted the clock, and this pause was decided on the old one.
          `UPDATE hosted_sites SET status = ?, paused_at = COALESCE(?, paused_at), updated_at = ?
           WHERE site_key = ? AND status = ? AND billing = ? AND stripe_subscription_id = ? AND past_due_since IS ? AND paused_at IS ?`
        )
        .bind(patch.status, patch.pausedAt ?? null, now.toISOString(), r.site_key, r.status, r.billing, r.stripe_subscription_id, r.past_due_since, r.paused_at)
        .run();
      if (changes(res) > 0) (patch.status === 'paused' ? done.paused : done.takenDown).push(r.site_key);
    } catch (err) {
      console.error('[lapse] could not change', r.site_key, (err as { name?: string })?.name ?? 'error');
    }
  }
  if (done.paused.length || done.takenDown.length) console.log('[lapse]', JSON.stringify(done));
  return done;
}
