// Times for class dates: stored in UTC ('YYYY-MM-DD HH:MM:SS', the way SQLite's datetime() writes
// them, so they compare with datetime('now')), entered and shown in the site's own time zone
// (lib/sites.ts timeZone). Plain Intl, no library: Workers and browsers both have the zone data.

import { timeWords } from './day-time-words';

export const DEFAULT_TIME_ZONE = 'America/Los_Angeles';

function parts(utcMs: number, tz: string): Record<string, number> {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const out: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(utcMs))) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return out;
}

/** Minutes the zone is ahead of UTC at that moment (e.g. -480 in Los Angeles in winter). */
export function zoneOffsetMinutes(utcMs: number, tz: string): number {
  const p = parts(utcMs, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour === 24 ? 0 : p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/;

/** "2027-01-09T10:00" on the site's clock → that moment in UTC, or null when it is not a time. */
export function localToUtc(local: string, tz: string): Date | null {
  const m = LOCAL.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // The offset at the guessed moment, checked again at the result (it differs across a clock change).
  let utc = wall - zoneOffsetMinutes(wall, tz) * 60000;
  const again = zoneOffsetMinutes(utc, tz);
  utc = wall - again * 60000;
  const back = parts(utc, tz);
  if (back.day !== d || back.month !== mo) return null;
  return new Date(utc);
}

/** A moment as SQLite stores it: 'YYYY-MM-DD HH:MM:SS' in UTC. */
export function toSql(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** A stored UTC time back to a Date. */
export function fromSql(s: string): Date {
  return new Date(`${s.replace(' ', 'T')}Z`);
}

/** A stored UTC time as the site's clock shows it, for a datetime-local input: "2027-01-09T10:00". */
export function utcToLocalInput(sql: string, tz: string): string {
  const p = parts(fromSql(sql).getTime(), tz);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour === 24 ? 0 : p.hour)}:${two(p.minute)}`;
}

/** "Saturday, January 9 at 10 AM" on the site's clock. */
export function formatWhen(sql: string, tz: string, opts: { year?: boolean } = {}): string {
  const day = opts.year ? fromSql(sql).toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : formatDay(sql, tz);
  return `${day} at ${formatTime(sql, tz)}`;
}

/** "Sunday, December 27" on the site's clock. */
export function formatDay(sql: string, tz: string): string {
  return fromSql(sql).toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' });
}

/** "10 AM to noon", "9:30 AM to 11 AM"; a date that ends on another day says which. */
export function formatSpan(startSql: string, endSql: string, tz: string): string {
  const end = formatTime(endSql, tz);
  return `${formatTime(startSql, tz)} to ${formatDay(startSql, tz) === formatDay(endSql, tz) ? end : `${formatDay(endSql, tz)}, ${end}`}`;
}

/** How a person says it: "Today, 3:12 PM", "Yesterday, 3:12 PM", "Dec 18, 3:12 PM", with the year once it is another one. */
export function formatRecent(sql: string, tz: string, now = new Date()): string {
  const day = (d: Date) => d.toLocaleDateString('en-US', { timeZone: tz });
  const at = fromSql(sql);
  const time = formatTime(sql, tz);
  if (day(at) === day(now)) return `Today, ${time}`;
  // The day before on the site's calendar: a day is 23 or 25 hours when the clocks change.
  const [m, d, y] = day(now).split('/').map(Number);
  if (day(at) === new Date(Date.UTC(y, m - 1, d - 1)).toLocaleDateString('en-US', { timeZone: 'UTC' })) return `Yesterday, ${time}`;
  const year = (d: Date) => d.toLocaleDateString('en-US', { timeZone: tz, year: 'numeric' });
  return `${at.toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric', ...(year(at) === year(now) ? {} : { year: 'numeric' }) })}, ${time}`;
}

/** "10 AM", "3:12 PM", "noon" on the site's clock: the one way a time is written, for visitors and the owner. */
export function formatTime(sql: string, tz: string): string {
  return timeWords(utcToLocalInput(sql, tz).slice(11));
}

/**
 * Like localToUtc, but exact: null for a time that doesn't exist on that day (the hour skipped when clocks go forward),
 * and the EARLIER moment for one that happens twice (the hour repeated when clocks go back). For scheduled email, where
 * a silently moved hour would surprise the client.
 */
export function exactLocalToUtc(local: string, tz: string): Date | null {
  const m = LOCAL.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // The two offsets around a clock change are the ones half a day either side.
  const found = [wall - zoneOffsetMinutes(wall - 43_200_000, tz) * 60000, wall - zoneOffsetMinutes(wall + 43_200_000, tz) * 60000].filter((utc) => {
    const p = parts(utc, tz);
    return p.year === y && p.month === mo && p.day === d && (p.hour === 24 ? 0 : p.hour) === h && p.minute === mi;
  });
  return found.length ? new Date(Math.min(...found)) : null;
}
