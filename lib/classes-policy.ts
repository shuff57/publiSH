// The privacy policy's bookings part (lib/classes.ts). No imports: the Worker's daily job
// (custom-worker.js) runs it too, outside the app bundle. Same pattern as the email list
// (lib/newsletter-policy.ts): on while the site offers classes or holds bookings, dated when that changes.

export interface ClassesPolicy {
  on: boolean;
  /** When it last turned on or off (YYYY-MM-DD); null when it never has. */
  changedAt: string | null;
}

export async function classesPolicy(db: D1Database, siteHasClasses: boolean): Promise<ClassesPolicy> {
  try {
    const [offered, held, stored] = await Promise.all([
      siteHasClasses ? db.prepare('SELECT 1 AS x FROM classes WHERE visible = 1 AND archived_at IS NULL LIMIT 1').first<{ x: number }>() : Promise.resolve(null),
      db.prepare('SELECT 1 AS x FROM bookings WHERE scrubbed_at IS NULL LIMIT 1').first<{ x: number }>(),
      db.prepare('SELECT is_on, changed_at FROM classes_state WHERE id = 1').first<{ is_on: number; changed_at: string }>(),
    ]);
    const on = !!offered || !!held;
    if (!stored && !on) return { on: false, changedAt: null };
    if (stored && !!stored.is_on === on) return { on, changedAt: stored.changed_at.slice(0, 10) };
    const today = new Date().toISOString().slice(0, 10);
    await db
      .prepare(`INSERT INTO classes_state (id, is_on, changed_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET is_on = excluded.is_on, changed_at = excluded.changed_at`)
      .bind(on ? 1 : 0, today)
      .run();
    return { on, changedAt: today };
  } catch (err) {
    console.error('[classes] policy state read failed; leaving bookings out', err);
    return { on: false, changedAt: null };
  }
}
