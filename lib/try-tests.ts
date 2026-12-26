// Try-it tests (migration 0098): the owner tries a second version (B) of ONE section of a published page, and publiSH
// says honestly which version gets more clicks (lib/try-stats.ts). Nothing switches on its own: the owner keeps A or B.
//
// HOW A VISITOR GETS A OR B. The Worker (custom-worker.js) picks for each page load, at random, before the page is
// drawn or looked up in the edge cache, and tells the page with the x-try-pick request header (always removed from
// what the visitor sent first, so nobody can choose for themselves). The home page's edge cache keeps one copy per
// version (lib/edge-cache.ts variant), so the 50/50 split stays real while the page is cached. Nothing is set or read
// in the visitor's browser: no cookie, no localStorage or sessionStorage. No IP address, browser string or device is
// used or kept. The same person may see both versions; that is the price of keeping nothing about them.
//
// Only page loads that page-views counts (lib/page-views.ts countableRequest: a browser opening the page, not a bot, a
// prefetch or a link checker) get a pick. Everything else (search engines, link previews, a client-side move between
// pages) gets A, uncounted, so search engines always see A.
//
// WHAT IS COUNTED. Per test, day and version: the page loads that showed it, and how many of those had a click on a
// link or a button. The page carries a signed token (test, version, day; HMAC with a key from AUTH_SECRET) and a tiny
// script that sends it once, on the first click (components/site-sections/TryClick.tsx, app/api/try/click). A token
// can be copied and sent again, so a day's clicks for a version can never go above its page loads (recordTryClick).
// Only daily totals are kept: nothing per visitor. Kept while the test runs and TRY_KEEP_DAYS after it ends.
//
// EDITING DURING A TEST is blocked, not restarted: Publish refuses a change to the tested section until the test
// ends (testedSectionChanged). Restarting would throw away weeks of counts on a small site over a typo, without the
// owner seeing it happen; a plain "Stop the test to edit this section" says what to do and loses nothing silently.
import { dropAdjust, sameArrangement, samePlacement } from './builder/adjust';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import type { PageDoc, Section, SectionDef, SectionDefs } from './builder/types';
import { validateDoc } from './builder/validate';
import { bufferToHex } from './auth/hex';
import { stableSiteKey } from './sites';

export type TryVersion = 'a' | 'b';
export type TryStatus = 'running' | 'kept_a' | 'kept_b' | 'stopped';

/** How long an ended test's numbers are kept (the daily cleanup, lib/retention.ts). The privacy page says so. */
export const TRY_KEEP_DAYS = 90;
/** The request header the Worker tells the page its pick with: "<test id>:<a|b>". */
export const PICK_HEADER = 'x-try-pick';
/** The click beacon's address and the most it may send. */
export const CLICK_PATH = '/api/try/click';
export const MAX_CLICK_BYTES = 200;

/** Ideas offered when the owner starts a test. Suggestions only: nothing is ever filled in for them. */
export const THINGS_TO_TRY: { title: string; text: string }[] = [
  { title: 'Say what you make', text: 'A headline that names the thing, like “Hand-poured soy candles”, tells people at once if they are in the right place.' },
  { title: 'Show the work first', text: 'A real photo of what you make, not a stock picture. People want to see the actual thing.' },
  { title: 'Show the price up front', text: 'People hold back when they can’t see what it costs. A “from $18” may be enough.' },
  { title: 'Say what happens next', text: 'A button that says where it goes, like “See the candles”, instead of “Learn more”.' },
];

/** Pages a test can run on: ordinary pages with one address (not a layout used by many pages, and not the not-found page). */
export function canTryPage(info: { key: string; kind: string; custom: boolean; offline: boolean }): boolean {
  if (info.kind !== 'page' || info.key === 'notFound') return false;
  return info.custom ? !info.offline : info.key === 'home' || info.key === 'maker';
}

/** Why this section can't have a second version, or null. */
export function sectionProblem(sec: Section, def: SectionDef | undefined): string | null {
  if (!def) return 'This kind of section can’t be tested.';
  if (def.required) return 'This is the page’s own part; it can’t be tested.';
  if (def.group !== 'content') return 'This section shows live shop information; try one with your own words or photos.';
  if (def.fields.length === 0) return 'This section has nothing to change.';
  if (sec.shared) return 'This is a shared section. Unlink it on this page first.';
  if (sec.hidden) return 'This section is hidden.';
  if (sec.show) return 'This section shows only between dates.';
  return null;
}

/** Key order and missing-vs-undefined don't matter: two sections are the same when their JSON says the same. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, canonical(x)])
    );
  }
  return v;
}
export const sameSection = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** B as it is kept: A's id, type and place on the page, with B's words, photos and layout. */
export function asVersionB(a: Section, b: Pick<Section, 'content' | 'layout'>): Section {
  return { id: a.id, type: a.type, content: b.content, layout: b.layout };
}

/** The page with the given version of the tested section (A is the page as published). */
export function withVersion(doc: PageDoc, t: { sectionId: string; b: Section }, version: TryVersion): PageDoc {
  if (version === 'a') return doc;
  // B keeps A's moved and resized blocks, unless B arranges the section differently (lib/builder/adjust.ts).
  const asB = (s: Section) => {
    const b = { ...s, content: t.b.content, layout: t.b.layout };
    const same = samePlacement(s.layout, t.b.layout) && sameArrangement(s, b, SECTION_DEFS[s.type]?.fields ?? []);
    return same ? b : dropAdjust(b);
  };
  return { ...doc, sections: doc.sections.map((s) => (s.id === t.sectionId ? asB(s) : s)) };
}

/**
 * A section as the page would keep it today: through validateDoc, as B is when a test starts (lib/try-admin.ts
 * startTry), not strict. So a section kind that gained, lost or changed a field after the test started compares A
 * as it would be saved now, and an untouched section never reads as changed. Falls back to the section as given.
 */
export function asSavedNow(sec: Section, defs: SectionDefs, kind = 'page'): Section {
  try {
    const v = validateDoc({ sections: [sec] }, defs, { strict: false, kind, isImageUrl: () => true });
    return v.ok ? v.value.sections[0] : sec;
  } catch {
    return sec;
  }
}

/** The tested section in `doc` is still A as it was published (both as the page would keep them today). */
export function stillA(doc: PageDoc, t: { sectionId: string; a: Section }, defs: SectionDefs, kind = 'page'): boolean {
  const now = doc.sections.find((s) => s.id === t.sectionId);
  return !!now && sameSection(asSavedNow(now, defs, kind), asSavedNow(t.a, defs, kind));
}

/** Why publishing `doc` must wait for the test on its page to end, or null when the tested section is unchanged. */
export function testedSectionChanged(doc: PageDoc, t: { sectionId: string; sectionName: string; a: Section }, defs: SectionDefs, kind = 'page'): string | null {
  if (stillA(doc, t, defs, kind)) return null;
  return `“${t.sectionName}” is being tested. Stop the test to edit this section.`;
}

/**
 * Where a change made on the editor's preview goes while version B shows there: into B while it is being written
 * ('b'), nowhere while a test runs on that section ('refuse': A can't change until it ends, and B never can), or the
 * draft as usual ('draft': another section, or A showing).
 */
export function previewChangeGoesTo(sectionId: string, shownB: { sectionId: string } | null, writing: { sectionId: string } | null, running: { sectionId: string } | null): 'b' | 'refuse' | 'draft' {
  if (!shownB || shownB.sectionId !== sectionId) return 'draft';
  if (writing && writing.sectionId === sectionId) return 'b';
  if (running && running.sectionId === sectionId) return 'refuse';
  return 'draft';
}

/** What the editor's section settings say while the preview shows version B of that section (its fields are hidden). */
export const LOOKING_AT_B = 'You’re looking at version B. Switch to A to edit the page.';
/** Said when the draft's copy of the tested section changed (Undo, Ask AI, a template...) while B was shown: B is turned
 *  off so the change can be seen. */
export const SHOWING_A_DRAFT_CHANGED = 'Showing A: your draft changed.';

// ── The pick ────────────────────────────────────────────────────────────────────────────────

/** A or B, at random, each with chance 1/2. */
export function pickVersion(rand: () => number = Math.random): TryVersion {
  return rand() < 0.5 ? 'a' : 'b';
}

export function parsePick(v: string | null | undefined): { testId: number; version: TryVersion } | null {
  const m = /^([1-9]\d{0,9}):([ab])$/.exec(v ?? '');
  return m ? { testId: Number(m[1]), version: m[2] as TryVersion } : null;
}

export const formatPick = (testId: number, version: TryVersion) => `${testId}:${version}`;

type Db = D1Database;

/**
 * Running tests by page address, read at most every RUNNING_TTL_MS per Worker isolate.
 *
 * After Keep A, Keep B or Stop, a Worker isolate may go on picking for up to RUNNING_TTL_MS: resetRunningCache runs
 * in the admin route, which is the Next bundle's own copy of this module, not the copy custom-worker.js reads. That
 * is harmless: the page checks again that the test is still running before it shows B (lib/try-render.ts), and
 * nothing is counted for an ended test (recordTryView, recordTryClick). Only Home's edge-cached copy of B
 * (lib/edge-cache.ts) can still be shown, while the isolate still picks: so after Keep A or Stop, B may show on Home
 * for up to about RUNNING_TTL_MS more; on other pages it stops at once. After Keep B, Home's ordinary cached copy can
 * show A for up to a minute, as after any Publish ("Home within a minute").
 */
const RUNNING_TTL_MS = 30_000;
let running: { at: number; byPath: Map<string, number> } | null = null;
/** Forgets this module copy's list (the tests, and the routes' own copy). */
export const resetRunningCache = () => {
  running = null;
};

/** The running test on this page address, or null. A database that can't be read means none (the page shows A). */
export async function runningTestAt(db: Db, path: string, now = Date.now()): Promise<number | null> {
  if (!running || now - running.at > RUNNING_TTL_MS) {
    let rows: { id: number; path: string }[] = [];
    try {
      rows = (await db.prepare("SELECT id, path FROM try_tests WHERE status = 'running'").all<{ id: number; path: string }>()).results ?? [];
    } catch {
      rows = [];
    }
    running = { at: now, byPath: new Map(rows.map((r) => [r.path, Number(r.id)])) };
  }
  return running.byPath.get(path) ?? null;
}

// ── Click tokens ────────────────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
async function hmac(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', k, enc.encode(message)));
}

/** This site's key for click tokens, from its AUTH_SECRET (lib/try-key.ts reads it). Null without a usable secret. */
export async function tryKeyFrom(secret: string, siteKey: string): Promise<string | null> {
  return secret.length >= 32 ? hmac(secret, `try-tests:v1:${stableSiteKey(siteKey)}`) : null;
}

export const dayOfUtc = (d: Date) => d.toISOString().slice(0, 10);

export async function clickToken(key: string, testId: number, version: TryVersion, day: string): Promise<string> {
  return `${testId}.${version}.${day}.${(await hmac(key, `${testId}.${version}.${day}`)).slice(0, 32)}`;
}

/** A token this site signed, for today or yesterday (a page left open past midnight), or null. */
export async function readClickToken(key: string, token: string, now = new Date()): Promise<{ testId: number; version: TryVersion; day: string } | null> {
  const m = /^([1-9]\d{0,9})\.([ab])\.(\d{4}-\d{2}-\d{2})\.([0-9a-f]{32})$/.exec(token);
  if (!m) return null;
  const [, id, version, day, sig] = m;
  if (day !== dayOfUtc(now) && day !== dayOfUtc(new Date(now.getTime() - 86_400_000))) return null;
  const want = (await hmac(key, `${id}.${version}.${day}`)).slice(0, 32);
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? { testId: Number(id), version: version as TryVersion, day } : null;
}

// ── Counting ────────────────────────────────────────────────────────────────────────────────

/** One page load that showed `version` (only while the test runs). */
export async function recordTryView(db: Db, testId: number, version: TryVersion, now = new Date()): Promise<void> {
  await db
    .prepare(
      `INSERT INTO try_test_days (test_id, day, version, views, clicks)
       SELECT ?1, ?2, ?3, 1, 0 WHERE EXISTS (SELECT 1 FROM try_tests WHERE id = ?1 AND status = 'running')
       ON CONFLICT(test_id, day, version) DO UPDATE SET views = views + 1`
    )
    .bind(testId, dayOfUtc(now), version)
    .run();
}

/** One page load with a click. Never more clicks than page loads for that day and version, so a copied token can't
 *  run the numbers up. True when it was counted. */
export async function recordTryClick(db: Db, t: { testId: number; version: TryVersion; day: string }): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE try_test_days SET clicks = clicks + 1
       WHERE test_id = ?1 AND day = ?2 AND version = ?3 AND clicks < views
         AND EXISTS (SELECT 1 FROM try_tests WHERE id = ?1 AND status = 'running')`
    )
    .bind(t.testId, t.day, t.version)
    .run();
  return Number(r.meta?.changes ?? 0) > 0;
}

// ── Tests ───────────────────────────────────────────────────────────────────────────────────

export interface TryTest {
  id: number;
  pageKey: string;
  path: string;
  sectionId: string;
  sectionName: string;
  a: Section;
  b: Section;
  status: TryStatus;
  startedAt: string;
  endedAt: string | null;
}

export interface TryTestWithCounts extends TryTest {
  counts: { a: { views: number; clicks: number }; b: { views: number; clicks: number } };
  /** Each day's page loads and clicks, oldest first (the result is read from these: lib/try-stats.ts verdictOver). */
  days: { day: string; a: { views: number; clicks: number }; b: { views: number; clicks: number } }[];
}

type Row = { id: number; page_key: string; path: string; section_id: string; section_name: string; a_json: string; b_json: string; status: TryStatus; started_at: string; ended_at: string | null };
const toTest = (r: Row): TryTest => ({
  id: Number(r.id),
  pageKey: r.page_key,
  path: r.path,
  sectionId: r.section_id,
  sectionName: r.section_name,
  a: JSON.parse(r.a_json) as Section,
  b: JSON.parse(r.b_json) as Section,
  status: r.status,
  startedAt: r.started_at,
  endedAt: r.ended_at,
});

/** The running test on a page, or null (also when the table isn't there yet). */
export async function getRunningTest(db: Db, pageKey: string): Promise<TryTest | null> {
  try {
    const r = await db.prepare("SELECT * FROM try_tests WHERE page_key = ? AND status = 'running'").bind(pageKey).first<Row>();
    return r ? toTest(r) : null;
  } catch {
    return null;
  }
}

/** A page's running test and the ones that ended in the last TRY_KEEP_DAYS days, newest first, with their totals. */
export async function listTests(db: Db, pageKey: string): Promise<TryTestWithCounts[]> {
  const { results } = await db
    .prepare(`SELECT * FROM try_tests WHERE page_key = ? AND (status = 'running' OR ended_at >= datetime('now', ?)) ORDER BY id DESC LIMIT 20`)
    .bind(pageKey, `-${TRY_KEEP_DAYS} days`)
    .all<Row>();
  const tests = (results ?? []).map(toTest);
  if (!tests.length) return [];
  const rows =
    (
      await db
        .prepare(`SELECT test_id, day, version, views, clicks FROM try_test_days WHERE test_id IN (${tests.map(() => '?').join(',')}) ORDER BY test_id, day`)
        .bind(...tests.map((t) => t.id))
        .all<{ test_id: number; day: string; version: TryVersion; views: number; clicks: number }>()
    ).results ?? [];
  return tests.map((t) => {
    const byDay = new Map<string, TryTestWithCounts['days'][number]>();
    for (const r of rows) {
      if (Number(r.test_id) !== t.id || (r.version !== 'a' && r.version !== 'b')) continue;
      const d = byDay.get(r.day) ?? { day: r.day, a: { views: 0, clicks: 0 }, b: { views: 0, clicks: 0 } };
      d[r.version] = { views: Number(r.views ?? 0), clicks: Number(r.clicks ?? 0) };
      byDay.set(r.day, d);
    }
    const days = [...byDay.values()].sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
    const counts = { a: { views: 0, clicks: 0 }, b: { views: 0, clicks: 0 } };
    for (const d of days) {
      for (const v of ['a', 'b'] as const) {
        counts[v].views += d[v].views;
        counts[v].clicks += d[v].clicks;
      }
    }
    return { ...t, counts, days };
  });
}

export async function getTest(db: Db, id: number): Promise<TryTest | null> {
  const r = await db.prepare('SELECT * FROM try_tests WHERE id = ?').bind(id).first<Row>();
  return r ? toTest(r) : null;
}

/** Starts a test; false when the page already has one running (one per page, enforced by the database too). */
export async function startTest(db: Db, t: { pageKey: string; path: string; sectionName: string; a: Section; b: Section }): Promise<number | null> {
  try {
    const r = await db
      .prepare('INSERT INTO try_tests (page_key, path, section_id, section_name, a_json, b_json) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(t.pageKey, t.path, t.a.id, t.sectionName.slice(0, 120), JSON.stringify(t.a), JSON.stringify(t.b))
      .first<{ id: number }>();
    resetRunningCache();
    return r ? Number(r.id) : null;
  } catch (err) {
    if (/UNIQUE/i.test(String((err as Error)?.message ?? err))) return null;
    throw err;
  }
}

/** Ends a running test; its numbers stay TRY_KEEP_DAYS days. False when it wasn't running. */
export async function endTest(db: Db, id: number, status: Exclude<TryStatus, 'running'>): Promise<boolean> {
  const r = await db.prepare("UPDATE try_tests SET status = ?, ended_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'").bind(status, id).run();
  resetRunningCache();
  return Number(r.meta?.changes ?? 0) > 0;
}

/** A page the owner made moved to a new address: its running test follows it. */
export async function moveTestPath(db: Db, pageKey: string, path: string): Promise<void> {
  await db.prepare("UPDATE try_tests SET path = ? WHERE page_key = ? AND status = 'running'").bind(path, pageKey).run().catch(() => {});
  resetRunningCache();
}

/** The daily cleanup: tests that ended more than TRY_KEEP_DAYS days ago, with their numbers. */
export async function purgeTryTests(db: Db): Promise<number> {
  const ago = `-${TRY_KEEP_DAYS} days`;
  await db.prepare(`DELETE FROM try_test_days WHERE test_id IN (SELECT id FROM try_tests WHERE status <> 'running' AND ended_at < datetime('now', ?))`).bind(ago).run();
  const r = await db.prepare(`DELETE FROM try_tests WHERE status <> 'running' AND ended_at < datetime('now', ?)`).bind(ago).run();
  return Number(r.meta?.changes ?? 0);
}
