// Days and times as the admin's own calendar and time list show them (components/admin-ui/DayTime.tsx). Plain calendar
// days ("2027-01-09") and clock times ("13:30"), with no time zone in them.
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const at = (day: string) => {
  const m = DAY.exec(day);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
};
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** "Saturday, January 9", with the year when it is not `today`'s. */
export function dayWords(day: string, today?: string, weekday: 'long' | 'short' = 'long'): string {
  const t = at(day);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', weekday, month: 'long', day: 'numeric', ...(today && day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });
}
export const addDays = (day: string, n: number) => iso(at(day) + n * 86_400_000);
/** The same day `n` months on, or that month's last day. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}
export const monthWords = (day: string) => new Date(at(day)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** The weeks of a day's month, Sunday first; null where the month has not begun or is over. */
export function monthWeeks(day: string): (string | null)[][] {
  const first = `${day.slice(0, 7)}-01`;
  const lead = new Date(at(first)).getUTCDay();
  const [y, m] = first.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: count }, (_, i) => addDays(first, i))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

const minutes = (time: string) => {
  const m = /^(\d{2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** "10 AM", "1:30 PM", "noon". */
export function timeWords(time: string): string {
  const n = minutes(time);
  if (Number.isNaN(n)) return '';
  if (n === 720) return 'noon';
  if (n === 0) return 'midnight';
  const h = Math.floor(n / 60);
  return `${h % 12 || 12}${n % 60 ? `:${String(n % 60).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}
/** "2 hours", "1 hour 30 minutes". */
function lengthWords(n: number): string {
  const h = Math.floor(n / 60);
  const m = n % 60;
  return [h && `${h} ${h === 1 ? 'hour' : 'hours'}`, m && `${m} minutes`].filter(Boolean).join(' ');
}

export interface TimeChoice { value: string; label: string }
/** Every quarter of an hour, in the parts of the day people think in. A time kept from before that is not one of them is there too. */
export function timeChoices(kept = ''): { part: string; times: TimeChoice[] }[] {
  const parts: [string, number, number][] = [['Morning', 360, 720], ['Afternoon', 720, 1020], ['Evening', 1020, 1440], ['Night', 0, 360]];
  const own = minutes(kept);
  return parts.map(([part, from, to]) => {
    const all = Array.from({ length: (to - from) / 15 }, (_, i) => from + i * 15);
    if (own >= from && own < to && own % 15) all.push(own);
    return { part, times: all.sort((a, b) => a - b).map((n) => ({ value: clock(n), label: timeWords(clock(n)) })) };
  });
}
/** The times after a start, each with how long that makes it: "noon (2 hours)". */
export function endChoices(starts: string, kept = ''): TimeChoice[] {
  const from = minutes(starts);
  if (Number.isNaN(from)) return [];
  const all: number[] = [];
  for (let n = from + 15; n < 1440; n += 15) all.push(n);
  const own = minutes(kept);
  if (!Number.isNaN(own) && !all.includes(own)) all.push(own);
  return all.sort((a, b) => a - b).map((n) => ({ value: clock(n), label: n > from ? `${timeWords(clock(n))} (${lengthWords(n - from)})` : timeWords(clock(n)) }));
}
