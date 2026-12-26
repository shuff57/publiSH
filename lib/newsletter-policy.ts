// The privacy policy's email-list part (lib/newsletter.ts). No imports: the Worker's daily job
// (custom-worker.js) runs it too, outside the app bundle.

export interface ListPolicy {
  /** Describe the email list in the policy. */
  on: boolean;
  /** When it last turned on or off (YYYY-MM-DD), which can date the policy; null when it never has. */
  changedAt: string | null;
}

/** True when a published page shows a visible email sign-up. */
export function docHasSignup(json: string | null): boolean {
  if (!json || !json.includes('"newsletter"')) return false;
  try {
    const doc = JSON.parse(json) as { sections?: { type?: string; hidden?: boolean }[] };
    return (doc.sections ?? []).some((s) => s.type === 'newsletter' && !s.hidden);
  } catch {
    return false;
  }
}

/**
 * Whether the policy describes the list: while a published page shows the sign-up, anyone is on
 * it (confirmed or waiting), or a fingerprint is kept for someone who left (email_suppressed, migration 0087: the
 * part is what says it is kept). When that differs from what was last stored, it is stored with today's
 * date, so the policy's "updated" date moves when the part appears or goes. Before migration 0058
 * (or on a site whose database lacks it) the list is off and nothing is written.
 */
export async function listPolicy(db: D1Database): Promise<ListPolicy> {
  try {
    const [pages, people, stored] = await Promise.all([
      db.prepare(`SELECT published FROM site_pages WHERE published LIKE '%"newsletter"%'`).all<{ published: string | null }>(),
      db.prepare('SELECT 1 AS x FROM newsletter_subscribers LIMIT 1').first<{ x: number }>(),
      db.prepare('SELECT is_on, changed_at FROM newsletter_state WHERE id = 1').first<{ is_on: number; changed_at: string }>(),
    ]);
    // Its own catch: a database without 0087 still answers from the list and the pages.
    const kept = people ? null : await db.prepare('SELECT 1 AS x FROM email_suppressed LIMIT 1').first<{ x: number }>().catch(() => null);
    const on = !!people || !!kept || (pages.results ?? []).some((p) => docHasSignup(p.published));
    if (!stored && !on) return { on: false, changedAt: null };
    if (stored && !!stored.is_on === on) return { on, changedAt: stored.changed_at.slice(0, 10) };
    const today = new Date().toISOString().slice(0, 10);
    await db
      .prepare(
        `INSERT INTO newsletter_state (id, is_on, changed_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET is_on = excluded.is_on, changed_at = excluded.changed_at`
      )
      .bind(on ? 1 : 0, today)
      .run();
    return { on, changedAt: today };
  } catch (err) {
    console.error('[newsletter] policy state read failed; leaving the email list out', err);
    return { on: false, changedAt: null };
  }
}
