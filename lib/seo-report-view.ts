// SEO tracking's month in words, for the client (lib/seo-tracking.ts SeoMonth): the same lines in Admin → Report
// (app/(admin)/admin/report) and in the monthly email (lib/email/templates/monthly-report.ts). Phone searches only
// (owner: mobile, depth 40). Relative imports only: the email is sent from the cron.
import type { SeoMonth } from './seo-tracking';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "1st", "2nd", "3rd", "11th", "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

export interface SeoRow {
  phrase: string;
  /** "4th", or "Not in the top 40". */
  place: string;
  /** "Up 2", "Down 1", "Same", or "" (no earlier month, or not found either month). */
  change: string;
  /** The competitor's place, or "" with no competitor. */
  competitor: string;
}

export interface SeoView {
  title: string;
  /** One or two sentences: how many phrases are near the top, what moved, and the competitor. */
  summary: string;
  rows: SeoRow[];
  /** The competitor's address, for the column heading, or null. */
  competitor: string | null;
  /** The site check, as lines ("Links to your own pages that don’t work: 3, on /menu"), critical first, or none. */
  audit: string[];
  /** The same lines in parts, so the email can set the page paths apart: `lead`, then `pages` joined by ", ", then `tail`. */
  auditParts: { lead: string; pages: string[]; tail: string }[];
  /** How many pages the site check read, or null without one. */
  pages: number | null;
  /** The check stopped early or skipped pages, in words; null when it read everything. */
  incomplete: string | null;
}

/** openSEO's critical and warning findings in plain words (lib/seo-tracking.ts AUDIT_ISSUE_TYPES). */
export const AUDIT_WORDS: Record<string, string> = {
  'server-error': 'Pages that answer with a server error',
  'broken-internal-link': 'Links to your own pages that don’t work',
  'missing-title': 'Pages without a title',
  'broken-page': 'Pages that don’t load',
  'duplicate-title': 'Pages sharing the same title',
  'duplicate-meta-description': 'Pages sharing the same search description',
  'duplicate-content': 'Pages with the same words as another',
  'multiple-h1': 'Pages with more than one main heading',
  'redirect-chain': 'Links that redirect more than once',
  'redirect-loop': 'Links that redirect in a circle',
  'canonical-conflict': 'Pages naming a different main address than they use',
  'thin-content': 'Pages with very few words',
  'orphan-page': 'Pages no other page links to',
  'no-outgoing-links': 'Pages with no links to the rest of your site',
};

/** Why a check stopped early, in words (lib/seo-tracking.ts AUDIT_INCOMPLETE). */
const STOP_WORDS: Record<string, string> = {
  'crawl-rate-limited': 'your site asked it to slow down',
  'crawl-time-limit': 'it ran out of time',
  'crawl-credits-exhausted': 'it ran out of checks for the month',
  'crawl-page-limit': 'it reached its page limit',
  'rate-limited-page': 'some pages asked it to slow down',
  'blocked-page': 'some pages turned it away',
  'javascript-rendering-suspected': 'some pages seem to need JavaScript to show their words',
};

const EXAMPLE_PAGES = 3;

export function seoView(m: SeoMonth): SeoView {
  const t = m.totals;
  const notIn = `Not in the top ${m.depth}`;
  const parts = [
    t.phrases
      ? `On Google phone searches, ${plural(t.top3, 'of your phrases', 'of your phrases')} ${t.top3 === 1 ? 'is' : 'are'} in the top 3 and ${t.top10} in the top 10 (of ${plural(t.phrases, 'phrase')} checked).`
      : 'No search phrases were checked this month. Add them in Get started.',
  ];
  if (t.phrases && (t.improved || t.declined)) parts.push(`${t.improved} moved up and ${t.declined} down since last month.`);
  if (m.competitor && t.phrases) parts.push(t.competitorAhead ? `${m.competitor} is ahead of you on ${plural(t.competitorAhead, 'phrase')}.` : `You are ahead of ${m.competitor} on every phrase you both show up for.`);
  const rows = m.phrases.map((p) => ({
    phrase: p.q,
    place: p.pos === null ? notIn : ordinal(p.pos),
    change: p.chg === null ? '' : p.chg > 0 ? `Up ${p.chg}` : p.chg < 0 ? `Down ${-p.chg}` : 'Same',
    competitor: m.competitor ? (p.comp === null ? notIn : ordinal(p.comp)) : '',
  }));
  // The site check: critical, then warning findings, one line per kind with its total and a few of the pages. Info
  // and kinds publiSH has no words for are only counted.
  const findings = m.audit?.findings ?? [];
  const shown = findings.filter((f) => (f.severity === 'critical' || f.severity === 'warning') && AUDIT_WORDS[f.type]);
  const kinds = [...new Set(shown.map((f) => f.type))].sort((a, b) => Number(shown.find((f) => f.type === b)?.severity === 'critical') - Number(shown.find((f) => f.type === a)?.severity === 'critical'));
  const auditParts = kinds.map((type) => {
    const of = shown.filter((f) => f.type === type);
    const total = of.reduce((n, f) => n + f.count, 0);
    const pages = [...new Set(of.map((f) => (f.page === '/' ? 'Home' : f.page)))];
    const more = pages.length > EXAMPLE_PAGES ? ` and ${plural(pages.length - EXAMPLE_PAGES, 'more page')}` : '';
    return { lead: `${AUDIT_WORDS[type]}: ${total}, on `, pages: pages.slice(0, EXAMPLE_PAGES), tail: more };
  });
  const minor = findings.length - shown.length;
  if (minor > 0) auditParts.push({ lead: `${plural(minor, 'smaller note')} for your web person, if you have one.`, pages: [], tail: '' });
  const audit = auditParts.map((a) => `${a.lead}${a.pages.join(', ')}${a.tail}`);
  const stops = (m.audit?.incomplete ?? []).map((t) => STOP_WORDS[t]).filter(Boolean);
  const incomplete = stops.length ? `This month’s check didn’t read every page: ${stops.join('; ')}. Next month’s may find more.` : null;
  return { title: 'Where you show up on Google', summary: parts.join(' '), rows, competitor: m.competitor, audit, auditParts, pages: m.audit ? m.audit.pages : null, incomplete };
}
