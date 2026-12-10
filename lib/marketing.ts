// The owner board's Marketing tab (marketing plan, Phase 0), on publiSH's own database (migration 0075):
// which clients get done-for-you marketing (a switch per client, off by default), their monthly checklist
// with the dates each task was last done, notes, and the monthly report's note and send record. Records
// only, like the trial ledger: nothing here reaches a client site, and Google Business Profile work is done
// by hand in Google's own tools.

export const TASKS = [
  { id: 'gbp1', label: 'Google Business Profile post 1' },
  { id: 'gbp2', label: 'Google Business Profile post 2' },
  { id: 'gbp3', label: 'Google Business Profile post 3' },
  { id: 'gbp4', label: 'Google Business Profile post 4' },
  { id: 'reviews', label: 'Reply to reviews' },
  { id: 'checks', label: 'Look at Checks on their pages' },
  { id: 'report', label: 'Send the monthly report' },
] as const;
export type TaskId = (typeof TASKS)[number]['id'];
export const isTask = (t: unknown): t is TaskId => TASKS.some((x) => x.id === t);

export const NOTE_MAX = 2000;
export const REPORT_NOTE_MAX = 1500;

export interface MarketingClient {
  key: string;
  enabled: boolean;
  reportEmail: string;
  notes: string;
}

/** "2027-01" for `now` (UTC). */
export const monthOf = (now: Date = new Date()) => now.toISOString().slice(0, 7);

export async function listMarketing(db: D1Database): Promise<Map<string, MarketingClient>> {
  const out = new Map<string, MarketingClient>();
  try {
    const { results } = await db.prepare('SELECT site_key, enabled, report_email, notes FROM marketing_clients').all<{ site_key: string; enabled: number; report_email: string; notes: string }>();
    for (const r of results ?? []) out.set(r.site_key, { key: r.site_key, enabled: !!r.enabled, reportEmail: r.report_email, notes: r.notes });
  } catch (err) {
    console.error('[marketing] read failed (migration 0075 applied?)', err instanceof Error ? err.name : 'error');
  }
  return out;
}

export async function saveClient(db: D1Database, key: string, patch: Partial<Omit<MarketingClient, 'key'>>): Promise<void> {
  const cur = (await listMarketing(db)).get(key) ?? { key, enabled: false, reportEmail: '', notes: '' };
  const next = { ...cur, ...patch };
  await db
    .prepare(
      `INSERT INTO marketing_clients (site_key, enabled, report_email, notes, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(site_key) DO UPDATE SET enabled = excluded.enabled, report_email = excluded.report_email, notes = excluded.notes, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(key, next.enabled ? 1 : 0, next.reportEmail, next.notes.slice(0, NOTE_MAX))
    .run();
}

export async function setTask(db: D1Database, key: string, month: string, task: TaskId, done: boolean): Promise<void> {
  if (done) {
    await db.prepare('INSERT OR IGNORE INTO marketing_tasks (site_key, month, task) VALUES (?, ?, ?)').bind(key, month, task).run();
  } else {
    await db.prepare('DELETE FROM marketing_tasks WHERE site_key = ? AND month = ? AND task = ?').bind(key, month, task).run();
  }
}

export interface ChecklistState {
  /** Tasks ticked this month. */
  done: Set<string>;
  /** When each task was last done, any month ("YYYY-MM-DD"). */
  last: Map<string, string>;
}

export async function checklist(db: D1Database, key: string, month: string): Promise<ChecklistState> {
  const done = new Set<string>();
  const last = new Map<string, string>();
  try {
    const { results } = await db
      .prepare('SELECT task, month, MAX(done_at) AS at FROM marketing_tasks WHERE site_key = ? GROUP BY task, month')
      .bind(key)
      .all<{ task: string; month: string; at: string }>();
    for (const r of results ?? []) {
      if (r.month === month) done.add(r.task);
      const day = r.at.slice(0, 10);
      if (!last.has(r.task) || day > last.get(r.task)!) last.set(r.task, day);
    }
  } catch {}
  return { done, last };
}

export interface ReportRecord {
  note: string;
  sentAt: string | null;
  error: string | null;
}

export async function reportRecord(db: D1Database, key: string, month: string): Promise<ReportRecord> {
  const r = await db
    .prepare('SELECT note, sent_at, error FROM marketing_reports WHERE site_key = ? AND month = ?')
    .bind(key, month)
    .first<{ note: string; sent_at: string | null; error: string | null }>()
    .catch(() => null);
  return { note: r?.note ?? '', sentAt: r?.sent_at ?? null, error: r?.error ?? null };
}

export async function saveReportNote(db: D1Database, key: string, month: string, note: string): Promise<void> {
  await db
    .prepare(`INSERT INTO marketing_reports (site_key, month, note) VALUES (?, ?, ?) ON CONFLICT(site_key, month) DO UPDATE SET note = excluded.note`)
    .bind(key, month, note.slice(0, REPORT_NOTE_MAX))
    .run();
}

/**
 * Claims a month's report before it is sent, so two runs (or a retry) never email twice. A claim that never
 * finished (a crash) can be taken again after a day.
 */
export async function claimReport(db: D1Database, key: string, month: string): Promise<boolean> {
  await db.prepare('INSERT OR IGNORE INTO marketing_reports (site_key, month) VALUES (?, ?)').bind(key, month).run();
  const r = (await db
    .prepare(
      `UPDATE marketing_reports SET claimed_at = CURRENT_TIMESTAMP, error = NULL
        WHERE site_key = ? AND month = ? AND sent_at IS NULL AND (claimed_at IS NULL OR claimed_at < datetime('now', '-1 day'))`
    )
    .bind(key, month)
    .run()) as { meta?: { changes?: number } };
  return (r.meta?.changes ?? 0) === 1;
}

export async function finishReport(db: D1Database, key: string, month: string, error: string | null): Promise<void> {
  await db
    .prepare(
      error
        ? 'UPDATE marketing_reports SET claimed_at = NULL, error = ? WHERE site_key = ? AND month = ?'
        : 'UPDATE marketing_reports SET sent_at = CURRENT_TIMESTAMP, error = ? WHERE site_key = ? AND month = ?'
    )
    .bind(error ? error.slice(0, 300) : null, key, month)
    .run();
}
