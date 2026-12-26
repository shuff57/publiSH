// Email campaigns, step 3: when a campaign goes (migration 0091). A day and an hour on the site's own clock
// (siteTimeZone), stored as UTC; optionally repeating every week or every month (owner, 2026-12-11).
// - Exact times only (lib/zoned-time.ts exactLocalToUtc): an hour skipped when the clocks go forward is refused when
//   scheduling; an hour that happens twice means the first one. A past hour, or the current one, is refused.
// - A repeat counts from its anchor: occurrence n is anchor + n weeks or n months (the 31st becomes the month's last
//   day), never "the last one plus a week", so it keeps the same wall-clock hour across clock changes and never drifts.
//   An occurrence that lands on a skipped hour goes at the next hour instead (it can't be refused at run time).
// Relative imports only: the Worker's scheduled run uses this too.
import { exactLocalToUtc } from './zoned-time';

export const REPEATS = ['none', 'week', 'month'] as const;
export type Repeat = (typeof REPEATS)[number];
export const isRepeat = (v: unknown): v is Repeat => (REPEATS as readonly string[]).includes(v as string);

/** How far ahead a campaign can be scheduled. */
export const MAX_AHEAD_DAYS = 366;

const ANCHOR = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):00$/;
const two = (n: number) => String(n).padStart(2, '0');

/** Occurrence n of a repeat, on the site's clock ("YYYY-MM-DDTHH:00"). n = 0 is the anchor itself. */
export function occurrenceLocal(anchor: string, repeat: Repeat, n: number): string | null {
  const m = ANCHOR.exec(anchor);
  if (!m) return null;
  const [y, mo, d, h] = m.slice(1).map(Number);
  if (repeat === 'none' || n === 0) return anchor;
  if (repeat === 'week') {
    const t = new Date(Date.UTC(y, mo - 1, d + 7 * n));
    return `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}T${two(h)}:00`;
  }
  const first = new Date(Date.UTC(y, mo - 1 + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${two(first.getUTCMonth() + 1)}-${two(Math.min(d, lastDay))}T${two(h)}:00`;
}

/** When occurrence n goes, in UTC. A skipped hour moves to the next hour. */
export function occurrenceUtc(anchor: string, repeat: Repeat, n: number, tz: string): Date | null {
  const local = occurrenceLocal(anchor, repeat, n);
  if (!local) return null;
  const exact = exactLocalToUtc(local, tz);
  if (exact) return exact;
  const m = ANCHOR.exec(local)!;
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) + 1));
  return exactLocalToUtc(`${next.getUTCFullYear()}-${two(next.getUTCMonth() + 1)}-${two(next.getUTCDate())}T${two(next.getUTCHours())}:00`, tz);
}

export type ScheduleInput = { when?: unknown; local?: unknown; repeat?: unknown };
export type Schedule = { sendAt: Date; localAt: string | null; repeat: Repeat };

/** What the Schedule form sends, checked: "now", or a whole hour on the site's clock in the future. */
export function checkSchedule(input: ScheduleInput, tz: string, now: Date): { ok: true; value: Schedule } | { ok: false; error: string } {
  if (input.when === 'now') return { ok: true, value: { sendAt: now, localAt: null, repeat: 'none' } };
  if (input.when !== 'later') return { ok: false, error: 'Choose Send now, or a day and an hour.' };
  const repeat = input.repeat === undefined ? 'none' : input.repeat;
  if (!isRepeat(repeat)) return { ok: false, error: 'Choose how often it repeats.' };
  const local = typeof input.local === 'string' ? input.local.trim() : '';
  const m = ANCHOR.exec(local);
  if (!m) return { ok: false, error: 'Choose a day and an hour.' };
  // A real day and hour first (Feb 30 or hour 24 aren't), so only a clock change gets the clock-change message.
  const [y, mo, d, h] = m.slice(1).map(Number);
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (h > 23 || day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return { ok: false, error: 'That isn’t a real day and hour. Choose another.' };
  const at = exactLocalToUtc(local, tz);
  if (!at) return { ok: false, error: 'That hour doesn’t happen on that day (the clocks change). Choose another hour.' };
  if (at.getTime() <= now.getTime()) return { ok: false, error: 'That time has passed. Choose a later one.' };
  if (at.getTime() > now.getTime() + MAX_AHEAD_DAYS * 86_400_000) return { ok: false, error: 'Choose a time within the next year.' };
  return { ok: true, value: { sendAt: at, localAt: local, repeat } };
}
