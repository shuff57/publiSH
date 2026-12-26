// The Feed list section (components/site-sections/FeedList.tsx): a list read from a JSON feed, so a new item shows
// up from the feed alone (decided 2026-12-11: "a general feed list"). The owner says which field is the name, writes
// lines and buttons with {field} in them, gives words for codes (status "live" → "Open"), and can show a button
// only when the item matches ("status != soon").
//
//   {field}          the item's value
//   {field:host}     a web address's host ("https://rashio.app/" → "rashio.app")
//   {field:words}    the words the owner gave for that code, or the value itself
//
// Fetched on the server, from https only, at most FEED_MAX_BYTES, within FEED_TIMEOUT_MS, kept a few minutes; every
// value is shown as text, and every address made from one must still be one a page may link to (safeHref).

import { safeHref } from './builder/rich-text';

export const FEED_MAX_BYTES = 512 * 1024;
export const FEED_TIMEOUT_MS = 3000;
export const FEED_MAX_ITEMS = 100;
export const FEED_TTL_MS = 5 * 60 * 1000;
const MAX_VALUE = 500;

export type FeedItem = Record<string, string>;

/**
 * Names that are never a field or a code: on an ordinary object they reach its prototype (changing every object in
 * the Worker, or reading values the site never set). Refused when saved and again when shown; items and words are
 * also built on objects with no prototype, and only read as their own keys.
 */
export const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
export const nameOk = (n: string) => /^[A-Za-z_][A-Za-z0-9_-]{0,39}$/.test(n) && !FORBIDDEN_NAMES.has(n);

/** A value an object holds itself (never one from its prototype). */
export function own<T>(o: Record<string, T> | undefined, key: string): T | undefined {
  return o && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined;
}
export interface FeedResult {
  items: FeedItem[];
  /** Why there are none (for the owner, in the editor). */
  error?: string;
}

/** A feed address the server may fetch: https, with a host, nothing else. */
/** Names (and the names under them) that are never on the public web. */
const PRIVATE_NAMES = ['localhost', 'internal', 'local', 'lan', 'home.arpa'];

export function feedUrlOk(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 300 || /[\s\\]/.test(raw)) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase().replace(/\.+$/, '');
    // A name on the web: never an IP address, this machine, a bare name with no dot, or a private network's name.
    if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return false;
    if (PRIVATE_NAMES.some((n) => host === n || host.endsWith(`.${n}`))) return false;
    return true;
  } catch {
    return false;
  }
}

/** The items at `path` ("apps", "data.items"; empty = the feed itself), each flattened to its plain values. */
export function feedItems(json: unknown, path = ''): FeedResult {
  let at: unknown = json;
  for (const key of path.split('.').map((k) => k.trim()).filter(Boolean)) {
    if (!at || typeof at !== 'object' || Array.isArray(at) || FORBIDDEN_NAMES.has(key) || !Object.prototype.hasOwnProperty.call(at, key)) return { items: [], error: `The feed has no "${path}" in it.` };
    at = (at as Record<string, unknown>)[key];
  }
  if (!Array.isArray(at)) return { items: [], error: path ? `"${path}" in the feed isn't a list.` : 'The feed isn’t a list. Say which list inside it to use.' };
  const items: FeedItem[] = [];
  for (const raw of at.slice(0, FEED_MAX_ITEMS)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    // A plain object (it goes from the server to the page editor in the browser, which takes only plain ones), made
    // with fromEntries, which never calls a __proto__ setter; forbidden names are dropped first and every read is
    // of its own keys (own, get).
    const entries: [string, string][] = [];
    for (const [k, v] of Object.entries(raw)) {
      if (!nameOk(k)) continue;
      if (typeof v === 'string') entries.push([k, v.slice(0, MAX_VALUE)]);
      else if (typeof v === 'number' || typeof v === 'boolean') entries.push([k, String(v)]);
    }
    items.push(Object.fromEntries(entries));
  }
  return { items };
}

const memo = new Map<string, { at: number; result: FeedResult }>();
/** Feeds kept per Worker at most; the oldest goes first. */
export const FEED_MEMO_MAX = 50;
export const FEED_MAX_HOPS = 3;

/** Fetches and reads a feed (kept FEED_TTL_MS per Worker, and in Cloudflare's cache). Never throws. */
export async function loadFeed(url: string, path = '', fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<FeedResult> {
  if (!feedUrlOk(url)) return { items: [], error: 'The feed address must start with https://.' };
  const key = feedKey(url, path);
  const hit = memo.get(key);
  if (hit && now - hit.at < FEED_TTL_MS) return hit.result;
  let result: FeedResult;
  try {
    const res = await fetchFollowing(url, fetchImpl);
    if (!res) result = { items: [], error: 'The feed moved somewhere it can’t be read from (only https addresses on the web, at most 3 moves).' };
    else if (!res.ok) result = { items: [], error: `The feed answered ${res.status}.` };
    else if (Number(res.headers.get('content-length') ?? 0) > FEED_MAX_BYTES) result = { items: [], error: 'The feed is too large (at most 512 KB).' };
    else {
      const text = await readCapped(res);
      result = text === null ? { items: [], error: 'The feed is too large (at most 512 KB).' } : feedItems(JSON.parse(text), path);
    }
  } catch (err) {
    result = { items: [], error: err instanceof SyntaxError ? 'The feed isn’t JSON.' : 'The feed didn’t answer in time.' };
  }
  memo.delete(key);
  memo.set(key, { at: now, result });
  while (memo.size > FEED_MEMO_MAX) memo.delete(memo.keys().next().value!);
  return result;
}

/**
 * The feed, following at most FEED_MAX_HOPS moves (redirects) by hand, each to an address feedUrlOk accepts (so a
 * move can't go to http, an IP address or this machine). Null when a move goes anywhere else, or too many.
 */
async function fetchFollowing(start: string, fetchImpl: typeof fetch): Promise<Response | null> {
  const signal = AbortSignal.timeout(FEED_TIMEOUT_MS);
  let url = start;
  for (let hop = 0; hop <= FEED_MAX_HOPS; hop++) {
    const res = await fetchImpl(url, { redirect: 'manual', signal, headers: { accept: 'application/json' }, cf: { cacheTtl: 300, cacheEverything: true } } as RequestInit);
    if (res.status < 300 || res.status > 399) return res;
    const to = res.headers.get('location');
    await res.body?.cancel().catch(() => {});
    if (!to) return null;
    let next: string;
    try {
      next = new URL(to, url).toString();
    } catch {
      return null;
    }
    if (!feedUrlOk(next)) return null;
    url = next;
  }
  return null;
}

/** The body as text, or null past FEED_MAX_BYTES (read in pieces, so a lying Content-Length can't get past it). */
async function readCapped(res: Response): Promise<string | null> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FEED_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function resetFeedCache() {
  memo.clear();
}

/** Words the owner gave for codes: { field: { code: words } }. */
export type CodeWords = Record<string, Record<string, string>>;

export function codeWords(rows: unknown): CodeWords {
  // No prototype anywhere: a field or code named like an Object property can only ever be a key here.
  const out: CodeWords = Object.create(null);
  if (!Array.isArray(rows)) return out;
  for (const r of rows) {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const field = typeof o.field === 'string' ? o.field.trim() : '';
    const code = typeof o.code === 'string' ? o.code.trim() : '';
    const words = typeof o.words === 'string' ? o.words : '';
    if (!field || !code || FORBIDDEN_NAMES.has(field) || FORBIDDEN_NAMES.has(code)) continue;
    const forField = own(out, field) ?? (out[field] = Object.create(null) as Record<string, string>);
    forField[code] = words;
  }
  return out;
}

/**
 * The section's own check on save (SECTION_DEFS.feedList.check): no field or code named like an Object property. Only
 * names are looked at: the name field, the words-for-codes fields and codes, every {field} in a template, and the
 * fields an "Only when" rule names; ordinary words ("A prototype of {name}") are fine.
 */
export function feedCheck(content: Record<string, unknown>): string | null {
  const names: string[] = [];
  if (typeof content.name === 'string' && content.name.trim()) names.push(content.name.trim());
  for (const r of Array.isArray(content.words) ? content.words : []) {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    for (const k of ['field', 'code']) if (typeof o[k] === 'string') names.push((o[k] as string).trim());
  }
  const lines = Array.isArray(content.lines) ? (content.lines as Record<string, unknown>[]) : [];
  const buttons = Array.isArray(content.buttons) ? (content.buttons as Record<string, unknown>[]) : [];
  const templates = [content.nameLink, content.text, content.note, content.badge, ...lines.map((l) => l?.template), ...buttons.flatMap((b) => [b?.label, b?.href, b?.when, b?.aria])];
  for (const t of templates) if (typeof t === 'string') for (const m of t.matchAll(/\{([A-Za-z_][A-Za-z0-9_-]*)/g)) names.push(m[1]);
  for (const b of buttons) {
    if (typeof b?.when !== 'string') continue;
    for (const clause of b.when.split(/\s+and\s+/i)) {
      const m = /^\s*(?:not\s+)?([A-Za-z_][A-Za-z0-9_-]*)/i.exec(clause);
      if (m) names.push(m[1]);
    }
  }
  const bad = names.find((n) => FORBIDDEN_NAMES.has(n));
  return bad ? `“${bad}” can’t be a field or a code in a feed list.` : null;
}

const TOKEN = /\{([A-Za-z_][A-Za-z0-9_-]{0,39})(?::(host|words))?\}/g;

/** One value as a template shows it. */
function value(item: FeedItem, field: string, how: string | undefined, words: CodeWords): string {
  const v = get(item, field);
  if (how === 'host') {
    try {
      const u = new URL(v);
      return /^https?:$/.test(u.protocol) ? u.host : '';
    } catch {
      return '';
    }
  }
  if (how === 'words') return own(own(words, field), v) ?? v;
  return v;
}

/** A template with each {field} filled in from the item (text: React shows it as text, never markup). */
export function fill(template: string, item: FeedItem, words: CodeWords = {}): string {
  return template.replace(TOKEN, (_, field: string, how?: string) => value(item, field, how, words));
}

/** A template that is a single {field} (or {field:…}): its field, so the page can mark the line with its code. */
export function soleField(template: string): string | null {
  const m = /^\{([A-Za-z_][A-Za-z0-9_-]{0,39})(?::(?:host|words))?\}$/.exec(template.trim());
  return m ? m[1] : null;
}

/** An address made from a template, or null when it isn't one a page may link to. */
export function fillHref(template: string, item: FeedItem): string | null {
  const href = fill(template, item);
  return href ? safeHref(href) : null;
}

/**
 * Whether an item matches "when" (empty: always). Clauses joined by "and":
 *   field            has a value          not field        has none
 *   field = code     field != code        field in a, b    field not in a, b
 *   field = {other}  field != {other}     (compares with another field)
 * Anything else never matches, so a mistyped rule hides the button rather than showing it everywhere.
 */
export function matches(when: string, item: FeedItem): boolean {
  const rule = when.trim();
  if (!rule) return true;
  return rule.split(/\s+and\s+/i).every((clause) => clauseMatches(clause.trim(), item));
}

/** An item's own value for a field ('' for none, and for a forbidden name). */
export const get = (item: FeedItem, field: string) => (FORBIDDEN_NAMES.has(field) ? '' : (own(item, field) ?? ''));

function clauseMatches(c: string, item: FeedItem): boolean {
  const F = '([A-Za-z_][A-Za-z0-9_-]{0,39})';
  let m = new RegExp(`^not\\s+${F}$`, 'i').exec(c);
  if (m) return !get(item, m[1]);
  m = new RegExp(`^${F}$`).exec(c);
  if (m) return !!get(item, m[1]);
  m = new RegExp(`^${F}\\s+(not\\s+in|in)\\s+(.+)$`, 'i').exec(c);
  if (m) {
    const list = m[3].split(',').map((s) => s.trim()).filter(Boolean);
    const inList = list.includes(get(item, m[1]));
    return /^not/i.test(m[2]) ? !inList : inList;
  }
  m = new RegExp(`^${F}\\s*(!=|=)\\s*(.+)$`).exec(c);
  if (m) {
    const other = /^\{([A-Za-z_][A-Za-z0-9_-]{0,39})\}$/.exec(m[3].trim());
    const right = other ? get(item, other[1]) : m[3].trim();
    const same = get(item, m[1]) === right;
    return m[2] === '=' ? same : !same;
  }
  return false;
}

/** The text with each `mark` (e.g. "SH") split out, for the page to set it apart (data-part="mark"). */
export function markParts(text: string, mark: string): { text: string; marked: boolean }[] {
  if (!mark) return [{ text, marked: false }];
  const out: { text: string; marked: boolean }[] = [];
  let rest = text;
  for (let i = rest.indexOf(mark); i >= 0; i = rest.indexOf(mark)) {
    if (i > 0) out.push({ text: rest.slice(0, i), marked: false });
    out.push({ text: mark, marked: true });
    rest = rest.slice(i + mark.length);
  }
  if (rest) out.push({ text: rest, marked: false });
  return out;
}

/** The feed sections on a page: each one's address and list, for the page to load before it renders. */
export function feedsOf(doc: { sections: { type: string; hidden?: boolean; content: Record<string, unknown> }[] }): { url: string; path: string }[] {
  const out: { url: string; path: string }[] = [];
  for (const s of doc.sections) {
    if (s.type !== 'feedList' || s.hidden) continue;
    const url = typeof s.content.url === 'string' ? s.content.url.trim() : '';
    const path = typeof s.content.list === 'string' ? s.content.list.trim() : '';
    if (url && !out.some((f) => f.url === url && f.path === path)) out.push({ url, path });
  }
  return out;
}

/** Where a page's loaded feeds keep one feed's result (ShopData.feeds), and the memo's key. */
export function feedKey(url: string, path: string) {
  return JSON.stringify([url, path]);
}

/** The feeds a page uses, loaded side by side: { "<url>#<path>": result }. */
export async function loadFeedsFor(doc: Parameters<typeof feedsOf>[0], fetchImpl: typeof fetch = fetch): Promise<Record<string, FeedResult>> {
  const list = feedsOf(doc);
  const results = await Promise.all(list.map((f) => loadFeed(f.url, f.path, fetchImpl)));
  return Object.fromEntries(list.map((f, i) => [feedKey(f.url, f.path), results[i]]));
}
