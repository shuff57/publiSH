// What the owner reads and types on the Classes screens (Admin → Classes): days and hours in plain words, what is still
// missing from a class, and what a save did. Pure functions, used on the server and in the browser; the server checks
// everything again (lib/classes.ts).
import { addDays } from './day-time-words';
import { formatDay, formatSpan, fromSql } from './zoned-time';

/** "$25", "25.50", 25 → cents; null when it is not a price. */
export function priceToCents(v: unknown): number | null {
  const s = String(v ?? '').replace(/[$,\s]/g, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

// ── Days and counts ──────────────────────────────────────────────────────────────────────────

/** "10 AM to noon": the same words visitors read (lib/zoned-time.ts). */
export const plainHours = formatSpan;

/** "Sunday, December 27"; with its year once it is half a year away, so a wrong year shows. */
export function plainDay(sql: string, tz: string, now = new Date()): string {
  const at = fromSql(sql);
  const far = Math.abs(at.getTime() - now.getTime()) > 180 * 24 * 3600_000;
  return far ? `${formatDay(sql, tz)}, ${at.toLocaleDateString('en-US', { timeZone: tz, year: 'numeric' })}` : formatDay(sql, tz);
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const about = /\b(child|children|kids?|teens?|bab(y|ies)|toddlers?|grown-?ups?|adults?|parents?|guardians?|ages?|aged \d+|years? old|\d+ and (up|over|older|under))\b/i;
/**
 * What a class's own words say about who can come: its sentences about children, grown-ups or ages, as the owner wrote them.
 * Said again where people are counted and on the booking, because at the top of the page it is read too early. '' when it
 * says nothing about that; no rule is ever made up.
 */
export function whoCanCome(description: string): string {
  const said = sentences(description).filter((s) => about.test(s)).join(' ');
  return said.length <= 300 ? said : '';
}
/** The description without those sentences, for a page that says them on a line of their own. */
export function theRest(description: string): string {
  if (!whoCanCome(description)) return description;
  return description.split('\n').map((line) => sentences(line).filter((s) => !whoCanCome(s)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const bring = /\b(bring|wear|clothes|clothing|apron|shoes|arrive|early|late|park|parking|allerg\w*|doors?|gate|upstairs|entrance|meet (?:us )?(?:at|by|in|on|outside|behind)|bell|buzzer)\b/i;
/** It says something to know before booking: who can come, what to bring or wear, when and where to arrive, how to pay. */
export const readFirst = (text: string) => about.test(text) || bring.test(text) || /\b(cash|cards?|pay|paid|deposit|refunds?|cancel\w*)\b/i.test(text);
/**
 * What to read once more after booking: what the class says about who can come and what to bring or wear. A class that says
 * nothing about that has its whole description again, when it is short.
 */
export function beforeYouCome(description: string): string {
  const said = sentences(description).filter((s) => bring.test(s) || !!whoCanCome(s)).join(' ');
  return said && said.length <= 420 ? said : whoCanCome(description) || (isShortDescription(description) ? description : '');
}
/** A class's description short enough to read before booking (its page) and again after (the booking). */
export const isShortDescription = (d: string) => !!d && d.length <= 420;
/** "Sunday, December 27, 10 AM to noon". */
export const plainWhen = (startSql: string, endSql: string, tz: string): string => `${plainDay(startSql, tz)}, ${plainHours(startSql, endSql, tz)}`;

/** The same on one line of a phone: "Sun, December 27, 10 AM to noon". */
export const shortWhen = (startSql: string, endSql: string, tz: string): string => plainWhen(startSql, endSql, tz).replace(/^([A-Z][a-z]{2})[a-z]*day, /, '$1, ');

export const peopleWords = (n: number) => (n === 1 ? '1 person' : `${n} people`);
/** How full a day is, said the same way on Home and in Classes. The owner may let in more people than there are places. */
export function bookedWords(coming: number, seats: number): string {
  if (coming <= 0) return `Nobody has booked yet, ${seats === 1 ? '1 place' : `${seats} places`}`;
  const of = coming > seats ? `${peopleWords(coming)} for ${seats === 1 ? '1 place' : `${seats} places`}` : `${coming} of ${seats === 1 ? '1 place' : `${seats} places`} booked`;
  return coming >= seats ? `Full: ${of}` : of;
}

// ── What is missing ──────────────────────────────────────────────────────────────────────────

/** One day of a class as it is typed: a day and two times, on the site's clock. */
export interface DayFields {
  day: string;
  starts: string;
  ends: string;
  /** Only for a class that finishes on another day. */
  endDay: string;
}
export const NO_DAY: DayFields = { day: '', starts: '', ends: '', endDay: '' };

export const PRICE_EMPTY = 'Type the price for one person, like 30. If it costs nothing, tick “It’s free”.';
export const PRICE_WRONG = 'Type the price as a number, like 45 or 45.50.';
export const PLACES_EMPTY = 'Type how many people can come, like 8.';
export const PLACES_WRONG = 'Type a whole number from 1 to 500.';
export const DAY_EMPTY = 'Choose the day.';

export const classNameProblem = (v: string): string | null => (v.trim() ? null : 'Type a name for the class, like Candle making.');

export function priceProblem(price: string, free: boolean): string | null {
  if (free) return null;
  if (!price.trim()) return PRICE_EMPTY;
  const cents = priceToCents(price);
  if (cents === null) return PRICE_WRONG;
  return cents ? null : 'Type a price above 0, or tick “It’s free”.';
}

export function placesProblem(v: string): string | null {
  if (!v.trim()) return PLACES_EMPTY;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 500 ? null : PLACES_WRONG;
}

export function hoursProblem(v: string): string | null {
  const n = Number(v);
  return v.trim() && Number.isInteger(n) && n >= 0 && n <= 720 ? null : 'Type a number of hours, like 24. Type 0 for any time before it starts.';
}

/** What to fix in one day, box by box. `today` is the site's own day ("2027-01-09"). */
export function dayProblems(d: DayFields, today?: string): Partial<Record<keyof DayFields, string>> {
  const out: Partial<Record<keyof DayFields, string>> = {};
  if (!d.day) out.day = DAY_EMPTY;
  else if (today && d.day < today) out.day = 'That day has gone. Choose a day still to come.';
  if (!d.starts) out.starts = 'Choose the time it starts.';
  if (!d.ends) out.ends = 'Choose the time it ends.';
  if (d.day && d.endDay && d.endDay < d.day) out.endDay = 'The last day is before the first day. Choose a later one.';
  else if (d.starts && d.ends && (!d.endDay || d.endDay === d.day) && d.ends <= d.starts)
    out.ends = 'It ends before it starts. Check morning (AM) and afternoon (PM).';
  return out;
}

/** A typed day as the class API takes it. */
export const dayTimes = (d: DayFields) => ({ start: `${d.day}T${d.starts.slice(0, 5)}`, end: `${d.endDay || d.day}T${d.ends.slice(0, 5)}` });

/** As many weeks in a row as one press can add. */
export const MAX_WEEKS = 52;
export const WEEKS_WRONG = `Type a whole number of weeks from 1 to ${MAX_WEEKS}.`;

/** A day as the class API takes it ("2027-01-09T10:00"), so many weeks on: the same weekday at the same time on the
 *  site's clock, also across a clock change. */
export const weeksOn = (local: string, weeks: number) => addDays(local.slice(0, 10), weeks * 7) + local.slice(10);

/** Two hours after a start time, or '' when that is past midnight. */
export function twoHoursOn(starts: string): string {
  const m = /^(\d{2}):(\d{2})/.exec(starts);
  const h = m ? Number(m[1]) + 2 : 24;
  return m && h < 24 ? `${String(h).padStart(2, '0')}:${m[2]}` : '';
}

// ── What a save did ──────────────────────────────────────────────────────────────────────────

/** Whether people can book now: the class shows, and the website takes bookings (lib/class-booking-open.ts). */
export interface ClassState {
  visible: boolean;
  open: boolean;
}

const HIDDEN = 'It is hidden, so people can’t see it yet. To show it, turn on “Show it on my site”.';
const NOT_OPEN = 'People can book it as soon as your site opens.';

/** After a new class is saved. */
export function classSaved(name: string, s: ClassState): string {
  if (!s.visible) return `${name} is saved. ${HIDDEN}`;
  return s.open ? `${name} is on your site. People can book it now.` : `${name} is saved. ${NOT_OPEN}`;
}

/** After a class is changed. */
export function changesSaved(s: ClassState & { /** Whether a day still to come has room. */ bookable: 'yes' | 'full' | 'none' }): string {
  if (!s.visible) return `Saved. ${HIDDEN}`;
  if (s.bookable === 'full') return 'Saved.';
  if (s.bookable === 'none') return 'Saved. Add a day below, so people can book it.';
  return s.open ? 'Saved. People can book it now.' : `Saved. ${NOT_OPEN}`;
}

/** After a day is added to a class. */
export function dayAdded(when: string, s: ClassState): string {
  if (!s.visible) return `${when} is added. The class is hidden, so people can’t see it yet.`;
  return s.open ? `${when} is on your site. People can book it now.` : `${when} is added. ${NOT_OPEN}`;
}

/** After several weeks of a day are added in one go. `skipped`: days that were on the class already. */
export function daysAdded(added: number, skipped: number, s: ClassState): string {
  const already = skipped ? ` ${skipped === 1 ? '1 day was' : `${skipped} days were`} already there.` : '';
  if (!added) return `Nothing new to add.${already}`;
  const them = added === 1 ? '1 day is' : `${added} days are`;
  if (!s.visible) return `${them} added. The class is hidden, so people can’t see ${added === 1 ? 'it' : 'them'} yet.${already}`;
  return s.open ? `${them} on your site. People can book ${added === 1 ? 'it' : 'them'} now.${already}` : `${them} added. People can book ${added === 1 ? 'it' : 'them'} as soon as your site opens.${already}`;
}

/** "Saturday, December 26" → "Sat, Dec 26", where there is little room. */
export const shortDay = (day: string) => day.replace(/[A-Z][a-z]{3,}/g, (w) => w.slice(0, 3));
