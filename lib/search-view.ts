// Google Search Console's month for a site, in words (SEO gaps item 4, part 3b): the shape publiSH keeps and sends
// (lib/search-numbers.ts, lib/signed-search-report.ts), a strict reader for it, and the lines that Admin → Report and
// the monthly email both show. No imports: the cron and the site both use it.

export const SEARCH_TOP = 5;
const TEXT_MAX = 120;
const PATH_MAX = 200;

export interface SearchTotals {
  clicks: number;
  impressions: number;
  /** Google's average place in its results (1 is the top); null when the site wasn't shown at all. */
  position: number | null;
}
export interface SearchTop {
  /** The search's words, or the page's path. */
  name: string;
  clicks: number;
  impressions: number;
}
export interface SearchMonth extends SearchTotals {
  month: string;
  queries: SearchTop[];
  pages: SearchTop[];
  /** False: read on the 1st, with Google's last few days not final yet. */
  final: boolean;
  /** The month before's totals, for the change; null when it isn't known. */
  before: SearchTotals | null;
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9 ? Math.round(v) : null);
const place = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v < 1e4 ? Math.round(v * 10) / 10 : null);

function readTotals(raw: unknown): SearchTotals | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const clicks = count(o.clicks);
  const impressions = count(o.impressions);
  if (clicks === null || impressions === null) return null;
  return { clicks, impressions, position: impressions > 0 ? place(o.position) : null };
}

function readTops(raw: unknown, paths: boolean): SearchTop[] | null {
  if (!Array.isArray(raw) || raw.length > SEARCH_TOP) return null;
  const out: SearchTop[] = [];
  for (const r of raw) {
    const o = r as Record<string, unknown> | null;
    const name = typeof o?.name === 'string' ? o.name.trim() : '';
    const clicks = count(o?.clicks);
    const impressions = count(o?.impressions);
    if (!name || name.length > (paths ? PATH_MAX : TEXT_MAX) || (paths && (!name.startsWith('/') || name.startsWith('//'))) || HIDDEN_ANY.test(name) || clicks === null || impressions === null) return null;
    out.push({ name, clicks, impressions });
  }
  return out;
}

/** A month as publiSH sent it, checked field by field (site side); null for anything else. */
export function readSearchMonth(raw: unknown, month: string): SearchMonth | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o.month !== month || typeof o.final !== 'boolean') return null;
  const totals = readTotals(o);
  const queries = readTops(o.queries, false);
  const pages = readTops(o.pages, true);
  const before = o.before === null ? null : readTotals(o.before);
  if (!totals || !queries || !pages || (o.before !== null && !before)) return null;
  return { month, ...totals, queries, pages, final: o.final, before };
}

/** A search's words as kept: one line, at most TEXT_MAX characters. */
/** Control, format and bidi characters: never kept in a search's words (they could hide or reorder text in the email). */
const HIDDEN = /[\p{Cc}\p{Cf}\u202A-\u202E\u2066-\u2069]/gu;
const HIDDEN_ANY = new RegExp(HIDDEN.source, 'u');
export const cleanQuery = (q: string) => q.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
/** A page's path as kept, from Google's address for it; null when it isn't on `host`. */
export function cleanPage(url: string, host: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.toLowerCase() !== host) return null;
    // One leading slash: "//evil.example/login" would read as an address in a mail app.
    return `/${u.pathname.replace(/^\/+/, '')}`.slice(0, PATH_MAX);
  } catch {
    return null;
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const more = (now: number, then: number, monthBefore: string) => {
  const d = now - then;
  return d === 0 ? `same as ${monthBefore}` : `${Math.abs(d).toLocaleString('en-US')} ${d > 0 ? 'more' : 'fewer'} than ${monthBefore}`;
};
/**
 * For the email: a word joiner after each dot and slash, so no mail app makes a search's words or a page's path into a
 * link (a search like "candles.example login", a path like "/go/evil.example").
 */
export const noAutoLink = (text: string) => text.replace(/([./])/g, '$1\u2060');

/** Lower is better: from 8.3 to 6.1 is up 2.2 places. */
export function placeChange(now: number, then: number): string {
  const d = Math.round((then - now) * 10) / 10;
  if (d === 0) return 'no change';
  const n = Math.abs(d).toFixed(1);
  return `${d > 0 ? 'up' : 'down'} ${n} ${n === '1.0' ? 'place' : 'places'}`;
}

export interface SearchView {
  title: string;
  lines: { label: string; value: string }[];
  queries: string[];
  pages: string[];
  /** Said when the site wasn't shown in any search that month. */
  none: string | null;
  /** Said when the month's last days aren't final yet. */
  early: string | null;
}

/** `monthLabel`/`beforeLabel`: "March 2027" and "February". */
export function searchView(m: SearchMonth, monthLabel: string, beforeLabel: string): SearchView {
  const b = m.before;
  const lines = [
    { label: 'Clicks from Google', value: `${plural(m.clicks, 'click')}${b ? ` (${more(m.clicks, b.clicks, beforeLabel)})` : ''}` },
    { label: 'Shown in Google searches', value: `${plural(m.impressions, 'time')}${b ? ` (${more(m.impressions, b.impressions, beforeLabel)})` : ''}` },
    {
      label: 'Average place in the results',
      value: m.position === null ? '—' : `${m.position.toFixed(1)}${b?.position != null ? ` (${placeChange(m.position, b.position)} from ${b.position.toFixed(1)} in ${beforeLabel})` : ''}`,
    },
  ];
  return {
    title: 'Found on Google search',
    lines,
    queries: m.queries.map((q) => `“${q.name}”: ${plural(q.clicks, 'click')}, shown ${plural(q.impressions, 'time')}`),
    pages: m.pages.map((p) => `${p.name === '/' ? 'Home' : p.name}: ${plural(p.clicks, 'click')}`),
    none: m.impressions === 0 ? `Google didn’t show the site in any searches in ${monthLabel}. A new site can take a few weeks to show up.` : null,
    early: m.final ? null : `Google’s numbers for the last few days of ${monthLabel} are early and can still change a little; Admin → Report shows the final ones from the 5th.`,
  };
}
