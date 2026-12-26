// Business days: every day but Saturday, Sunday and US federal holidays (5 U.S.C. 6103), on calendar dates (YYYY-MM-DD).
// A holiday on a Saturday is kept the Friday before, on a Sunday the Monday after (as federal offices observe them).
// Used for the 5-business-day cancel right on class passes (lib/class-passes.ts). No imports: the daily job uses it too.

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const weekday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** The nth (1-based) weekday `wd` (0 = Sunday) of a month; n = -1 is the last. */
function nthWeekday(y: number, m: number, wd: number, n: number): number {
  if (n > 0) return 1 + ((wd - weekday(y, m, 1) + 7) % 7) + (n - 1) * 7;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - ((weekday(y, m, last) - wd + 7) % 7);
}

/** A fixed-date holiday as observed: Saturday → the Friday before, Sunday → the Monday after. */
function observed(y: number, m: number, d: number): string {
  const wd = weekday(y, m, d);
  const t = new Date(Date.UTC(y, m - 1, d + (wd === 6 ? -1 : wd === 0 ? 1 : 0)));
  return t.toISOString().slice(0, 10);
}

const cache = new Map<number, Set<string>>();

/** The observed US federal holidays of a year (New Year's Day of the next year included when it falls on Dec 31). */
export function federalHolidays(y: number): Set<string> {
  const known = cache.get(y);
  if (known) return known;
  const days = new Set([
    observed(y, 1, 1),
    ymd(y, 1, nthWeekday(y, 1, 1, 3)), // Birthday of Martin Luther King, Jr.
    ymd(y, 2, nthWeekday(y, 2, 1, 3)), // Washington's Birthday
    ymd(y, 5, nthWeekday(y, 5, 1, -1)), // Memorial Day
    observed(y, 6, 19), // Juneteenth
    observed(y, 7, 4),
    ymd(y, 9, nthWeekday(y, 9, 1, 1)), // Labor Day
    ymd(y, 10, nthWeekday(y, 10, 1, 2)), // Columbus Day
    observed(y, 11, 11), // Veterans Day
    ymd(y, 11, nthWeekday(y, 11, 4, 4)), // Thanksgiving Day
    observed(y, 12, 25),
    observed(y + 1, 1, 1), // a Saturday New Year's Day is observed on Dec 31
  ]);
  cache.set(y, days);
  return days;
}

export function isBusinessDay(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const wd = weekday(y, m, d);
  return wd !== 0 && wd !== 6 && !federalHolidays(y).has(date);
}

/** The nth business day after `date` (not counting `date` itself). */
export function addBusinessDays(date: string, n: number): string {
  const t = new Date(`${date}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    t.setUTCDate(t.getUTCDate() + 1);
    if (isBusinessDay(t.toISOString().slice(0, 10))) left--;
  }
  return t.toISOString().slice(0, 10);
}
