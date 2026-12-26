// "Where, when and how to reach us", for the footer and the contact page: the answers from Admin → Pages → Site
// facts, and whether the business is open right now on its own clock. Pure functions; lib/visit-site.ts reads them.
import { parseDays, parseTimes, type HoursLine } from './structured-data';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export interface VisitInfo {
  address: string;
  phone: string;
  hours: HoursLine[];
  /** "Open now, until 5 PM", worked out when the page was made; null when the hours can't be read for certain. */
  status: OpenStatus | null;
}

export interface OpenStatus {
  open: boolean;
  text: string;
  /** Closed: until when the text is true (they open, or the day changes and "tomorrow" is today), in ms. */
  until?: number;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** 600 → "10 AM", 1050 → "5:30 PM"; the end of the day reads "midnight". */
function clock(mins: number): string {
  if (mins >= 24 * 60) return 'midnight';
  if (mins === 720) return 'noon';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** An owner's line of hours the way every other time is written: "10 am – 6 pm" → "10 AM to 6 PM". Left as typed when it
 *  can't be read for certain, says more than times, or is on a 24-hour clock. */
export function hoursWords(time: string): string {
  const times = /[ap]\.?\s?m\b|noon|midnight/i.test(time) ? parseTimes(time) : null;
  return times?.length ? times.map((t) => `${clock(minutes(t.opens))} to ${clock(closing(t.closes))}`).join(', ') : time;
}

/** The day (0 = Monday) and minute of the day on the business's own clock. */
function localNow(now: Date, tz: string): { day: number; mins: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value])
  );
  return { day: DAYS.indexOf(p.weekday), mins: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/** A line that ends at 23:59 means the end of the day. */
const closing = (hhmm: string) => (hhmm === '23:59' ? 24 * 60 : minutes(hhmm));

/**
 * Open or closed now, and what happens next. Null when any line can't be read for certain ("9-5", "by appointment") or
 * the business is never open: the hours are then only shown as written.
 */
export function openStatus(hours: HoursLine[], now: Date, tz: string): OpenStatus | null {
  const week: { from: number; to: number }[][] = DAYS.map(() => []);
  const shut = new Set<string>();
  for (const l of hours) {
    const days = parseDays(l.days);
    const times = parseTimes(l.time);
    if (!days || !times) return null;
    for (const d of days) {
      if (!times.length) shut.add(d);
      week[DAYS.indexOf(d)].push(...times.map((t) => ({ from: minutes(t.opens), to: closing(t.closes) })));
    }
  }
  // "Every day 10 to 5" and "Sunday, Closed" together: the day named as closed is closed.
  for (const d of shut) week[DAYS.indexOf(d)] = [];
  for (const day of week) day.sort((a, b) => a.from - b.from);
  if (!week.some((d) => d.length)) return null;
  const { day, mins } = localNow(now, tz);
  const current = week[day].find((t) => mins >= t.from && mins < t.to);
  if (current) return { open: true, text: current.from === 0 && current.to >= 24 * 60 ? 'Open all day' : `Open now, until ${clock(current.to)}` };
  for (let ahead = 0; ahead <= 7; ahead++) {
    const next = week[(day + ahead) % 7].find((t) => ahead > 0 || t.from > mins);
    if (next) {
      const when = ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : DAYS[(day + ahead) % 7];
      const left = Math.min(ahead * 24 * 60 + next.from, 24 * 60) - mins;
      return { open: false, text: `Closed now. Opens ${when} at ${clock(next.from)}`, until: (Math.floor(now.getTime() / 60_000) + left) * 60_000 };
    }
  }
  return null;
}

/** Directions to an address, in whatever maps app the visitor's phone or computer uses for this link. */
export function directionsHref(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address.replace(/\s*\n\s*/g, ', '))}`;
}

/** A phone number as a tel: link, when it has enough digits to call. */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 7 ? `tel:${digits}` : null;
}
