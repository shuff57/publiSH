// Daily (custom-worker.js scheduled()): a reminder for every class date starting in the next day or so,
// once per booking and date (booking_reminders). The cron runs once a day, so "tomorrow" is a window:
// dates starting 12 to 36 hours from the run. Runs outside Next.js: relative imports only; the EMAIL
// binding comes from env.
import { classReminder } from './email/templates/class-reminder';
import { site, siteTimeZone } from './site';

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string; replyTo?: string }): Promise<unknown>;
}
export interface ReminderEnv {
  EMAIL?: Binding;
}

const MAX_PER_RUN = 100;

export async function sendClassReminders(db: D1Database, env: ReminderEnv): Promise<{ sent: number; failed: number; reason?: string }> {
  if (!site().classes) return { sent: 0, failed: 0, reason: 'classes off' };
  if (!env.EMAIL) return { sent: 0, failed: 0, reason: 'EMAIL binding missing' };
  const { results } = await db
    .prepare(
      `SELECT b.id AS booking_id, d.id AS date_id, b.name, b.email, b.seats, c.name AS class_name, c.place, d.starts_at, d.ends_at, d.online_url
         FROM bookings b
         JOIN classes c ON c.id = b.class_id
         JOIN class_dates d ON (d.id = b.date_id OR (b.date_id IS NULL AND d.class_id = b.class_id))
        WHERE b.status = 'booked' AND b.scrubbed_at IS NULL AND d.cancelled_at IS NULL
          AND d.starts_at > datetime('now', '+12 hours') AND d.starts_at <= datetime('now', '+36 hours')
          AND NOT EXISTS (SELECT 1 FROM booking_reminders r WHERE r.booking_id = b.id AND r.date_id = d.id)
        ORDER BY d.starts_at LIMIT ${MAX_PER_RUN}`
    )
    .all<{ booking_id: number; date_id: number; name: string; email: string; seats: number; class_name: string; place: string; starts_at: string; ends_at: string; online_url: string | null }>();
  const tz = siteTimeZone();
  let sent = 0;
  let failed = 0;
  for (const r of results ?? []) {
    // Claim it first, so a retry or an overlapping run never sends twice.
    const claim = await db.prepare('INSERT OR IGNORE INTO booking_reminders (booking_id, date_id) VALUES (?, ?)').bind(r.booking_id, r.date_id).run();
    if ((claim.meta?.changes ?? 0) !== 1) continue;
    const content = classReminder({ name: r.name, className: r.class_name, startsAt: r.starts_at, endsAt: r.ends_at, place: r.place, onlineUrl: r.online_url, seats: r.seats, tz, siteName: site().name });
    let ok = true;
    let error: string | null = null;
    try {
      await env.EMAIL.send({ from: { ...site().emailFrom }, to: r.email, subject: content.subject, text: content.text, html: content.html });
      sent++;
    } catch (err) {
      ok = false;
      failed++;
      error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
    }
    await db.prepare('INSERT INTO email_log (kind, to_email, success, error) VALUES (?, ?, ?, ?)').bind('booking_reminder', r.email, ok ? 1 : 0, error).run();
  }
  return { sent, failed };
}
