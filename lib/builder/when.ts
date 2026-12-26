// When a section shows: an optional window on the site's own clock ("from 20 Dec until 2 Jan"), once or
// every year. Visitors' pages leave a section out while it is outside its window (showingNow), with no
// Publish needed when the day comes; the editor keeps it in the preview, dimmed, with a tag (showLabel).
//
// Dates are kept as the owner typed them, in the site's time zone: "YYYY-MM-DD", or "YYYY-MM-DDTHH:MM"
// when a time matters. A date alone means the whole day: "from" starts at midnight, "until" runs to the
// end of that day; with a time, the section goes at that minute. "Every year" ignores the year and may
// run over New Year (20 Dec to 2 Jan). No imports: the engine knows nothing of the site.
import type { PageDoc, Section } from './types';

export interface ShowWhen {
  from?: string;
  until?: string;
  /** Every year on the same days (needs both dates). */
  yearly?: boolean;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A real day (and minute), as the owner typed it; null otherwise. */
function parse(v: string): { y: number; mo: number; d: number; time: string | null } | null {
  const m = LOCAL.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  // A real day of that year (no 31 Apr). 29 Feb can start or end an every-year window: it compares as "02-29".
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return null;
  if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null;
  return { y, mo, d, time: m[4] !== undefined ? `${m[4]}:${m[5]}` : null };
}

/** Comparable keys: "from" = its minute (midnight for a day); "until" = its minute, or the next day's start. */
const fromKey = (v: string) => (v.includes('T') ? v : `${v}T00:00`);
const untilKey = (v: string) => (v.includes('T') ? v : `${v}T24:00`);
const md = (key: string) => key.slice(5); // "MM-DDTHH:MM"

/** Checks a section's window from a request: the clean value, null for none, or what is wrong (in words). */
/**
 * Days as typed, for a draft: each one kept only when it is written as a day (or a day and a time),
 * whether or not the pair makes sense yet. The editor says what is wrong (cleanShow); Publish refuses it.
 */
export function draftShow(raw: unknown): ShowWhen | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const day = (v: unknown) => (typeof v === 'string' && LOCAL.test(v) ? v : undefined);
  const from = day(o.from);
  const until = day(o.until);
  if (!from && !until) return null;
  return { ...(from ? { from } : {}), ...(until ? { until } : {}), ...(o.yearly === true && from && until ? { yearly: true } : {}) };
}

export function cleanShow(raw: unknown): { ok: true; value: ShowWhen | null } | { ok: false; error: string } {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== 'object') return { ok: false, error: 'The dates it shows on could not be read.' };
  const o = raw as Record<string, unknown>;
  const read = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const from = read(o.from);
  const until = read(o.until);
  if ((from && !parse(from)) || (until && !parse(until))) return { ok: false, error: 'One of the dates it shows on is not a real date.' };
  if (!from && !until) return { ok: true, value: null };
  const yearly = o.yearly === true;
  if (yearly && !(from && until)) return { ok: false, error: 'To show every year, give both the first and the last day.' };
  if (!yearly && from && until && untilKey(until) <= fromKey(from)) return { ok: false, error: 'The last day it shows is before the first.' };
  if (yearly && md(untilKey(until!)) === md(fromKey(from!))) return { ok: false, error: 'To show every year, the first and last day need to differ.' };
  return { ok: true, value: { ...(from ? { from } : {}), ...(until ? { until } : {}), ...(yearly ? { yearly } : {}) } };
}

/** The minute it is now on the site's clock, as "YYYY-MM-DDTHH:MM". */
export function localNow(nowMs: number, tz: string): string {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(nowMs))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

/** Where a section stands now: always on, showing in its window, waiting for it, or (once only) ended. */
export type ShowPhase = 'always' | 'now' | 'soon' | 'ended';

export function showPhase(show: ShowWhen | undefined, now: string): ShowPhase {
  if (!show || (!show.from && !show.until)) return 'always';
  if (show.yearly && show.from && show.until) {
    const [a, b, n] = [md(fromKey(show.from)), md(untilKey(show.until)), md(now)];
    const inside = a < b ? n >= a && n < b : n >= a || n < b;
    return inside ? 'now' : 'soon';
  }
  if (show.from && now < fromKey(show.from)) return 'soon';
  if (show.until && now >= untilKey(show.until)) return 'ended';
  return 'now';
}

/** Whether visitors see this section at that minute (hidden sections never). */
export function isShowing(s: Section, now: string): boolean {
  if (s.hidden) return false;
  const p = showPhase(s.show, now);
  return p === 'always' || p === 'now';
}

/** The page as visitors see it at `nowMs`: sections outside their window are left out (marked hidden). */
export function showingNow(doc: PageDoc, nowMs: number, tz: string): PageDoc {
  if (!doc.sections.some((s) => s.show)) return doc;
  const now = localNow(nowMs, tz);
  return { ...doc, sections: doc.sections.map((s) => (s.show && !s.hidden && !isShowing(s, now) ? { ...s, hidden: true } : s)) };
}

/** "20 Dec", "20 Dec 2027" (another year), "20 Dec, 6 PM". */
function day(v: string, nowYear: number, withYear: boolean): string {
  const p = parse(v);
  if (!p) return v;
  const year = withYear && p.y !== nowYear ? ` ${p.y}` : '';
  let time = '';
  if (p.time) {
    const [h, m] = p.time.split(':').map(Number);
    time = `, ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${p.d} ${MONTHS[p.mo - 1]}${year}${time}`;
}

/** A short tag for the editor ("Shows 20 Dec – 2 Jan", "Every year, 20 Dec – 2 Jan", "Ended 2 Jan"), or null. */
export function showLabel(show: ShowWhen | undefined, now: string): string | null {
  const phase = showPhase(show, now);
  if (phase === 'always' || !show) return null;
  const y = Number(now.slice(0, 4));
  const yearly = !!show.yearly;
  const f = show.from ? day(show.from, y, !yearly) : '';
  const u = show.until ? day(show.until, y, !yearly) : '';
  if (phase === 'ended') return `Ended ${u}`;
  if (yearly) return `Every year, ${f} – ${u}`;
  if (f && u) return `Shows ${f} – ${u}`;
  return f ? `Shows from ${f}` : `Shows until ${u}`;
}
