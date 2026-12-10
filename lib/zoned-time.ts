// Times for class dates: stored in UTC ('YYYY-MM-DD HH:MM:SS', the way SQLite's datetime() writes
// them, so they compare with datetime('now')), entered and shown in the site's own time zone
// (lib/sites.ts timeZone). Plain Intl, no library: Workers and browsers both have the zone data.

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

/** "Saturday, January 9, 10:00 AM" on the site's clock. */
export function formatWhen(sql: string, tz: string, opts: { year?: boolean } = {}): string {
  return fromSql(sql).toLocaleString('en-US', {
    timeZone: tz,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(opts.year ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "10:00 AM" on the site's clock. */
export function formatTime(sql: string, tz: string): string {
  return fromSql(sql).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
}
