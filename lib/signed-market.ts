// The makers directory's two signed messages between publiSH and a hosted site (docs: makers directory design,
// "How a hosted shop gets listed"). Both use the site's own report key (REPORT_KEY, lib/signed-report.ts), and each
// message opens with its own words, so a signature made for the report, the flags or the other message here can
// never pass as one of these:
// - The pull: publiSH asks GET /api/publish/market-card on the site once a day ("publiSH market request"), and the
//   site answers its card, signed for that request's nonce ("publiSH market answer"). The site refuses a bad
//   signature (constant time), a time more than SKEW_SEC off, a nonce it has seen, and more than PER_HOUR a hour
//   (its own table, market_requests, migration 0089).
// - Refresh now: the site asks publiSH to pull it again ("publiSH market refresh"), a POST to
//   /api/publish/market-refresh?site=<key>. It carries no data; publiSH refuses a bad signature, a stale time, a site
//   not on its board, a nonce it has seen (market_refresh_nonces) and more than one ask per site in REFRESH_GAP_SEC.
//   The ask sent when the owner unticks the listing carries &why=optout, inside the signature, and skips the gap
//   while publiSH still holds the site as listed: Ask AI waits on that pull (lib/market-listing.ts).
// - The credit check, inside the pull: publiSH also sends the slugs of the shop's pieces that have "Made together"
//   credits (at most MAX_CREDIT_SLUGS, comma-separated in CREDIT_SLUGS_HEADER) and a signature over them bound to the
//   pull's nonce ("publiSH market credit pieces", CREDIT_SIG_HEADER), and the shop answers which are still on it in
//   its signed answer ({ creditPieces: { present } }). Headers, not the query, so a site on older code (which refuses
//   any query) just ignores them: no creditPieces in its answer, which publiSH reads as "unknown", never as "gone".
//
// Relative imports only (custom-worker.js runs the daily pull).
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { hmac, H, SKEW_SEC } from './signed-report';
import { resolveSiteKey, stableSiteKey } from './sites';
import { isCraft, type CraftSlug } from './market-crafts';

export const MARKET_PATH = '/api/publish/market-card';
export const REFRESH_PATH = '/api/publish/market-refresh';
/** Pulls a site answers in an hour (the daily pull, the owner's and the site's refreshes). */
export const PER_HOUR = 30;
/** One "Refresh now" per site in this many seconds. */
export const REFRESH_GAP_SEC = 10 * 60;
/** At most this many pieces on a maker's card. */
export const MAX_PIECES = 8;
/** A card's answer never needs more than this; a bigger one is refused before it is read. */
export const MAX_BODY = 64 * 1024;
/** At most this many credited slugs asked about in one pull (publiSH asks about the least recently checked first). */
export const MAX_CREDIT_SLUGS = 100;
export const CREDIT_SLUGS_HEADER = 'x-publish-credit-slugs';
export const CREDIT_SIG_HEADER = 'x-publish-credit-sig';
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

export const marketRequestMessage = (method: string, path: string, siteKey: string, ts: string, nonce: string) =>
  ['publiSH market request', method.toUpperCase(), path, stableSiteKey(siteKey), ts, nonce].join('\n');
export const marketResponseMessage = (nonce: string, body: string) => ['publiSH market answer', nonce, body].join('\n');
export const creditSlugsMessage = (nonce: string, list: string) => ['publiSH market credit pieces', nonce, list].join('\n');
/** Why a site asks for a refresh: '' (Refresh now) or 'optout' (the owner just unticked the listing). */
export type RefreshWhy = '' | 'optout';
export const refreshMessage = (method: string, path: string, siteKey: string, why: RefreshWhy, ts: string, nonce: string) =>
  ['publiSH market refresh', method.toUpperCase(), path, stableSiteKey(siteKey), why, ts, nonce].join('\n');

const newNonce = () => bufferToHex(crypto.getRandomValues(new Uint8Array(16)));

type Signed = { ts: string; nonce: string; sig: string };
function readSigned(req: Request): Signed | null {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  return /^\d{9,12}$/.test(ts) && /^[0-9a-f]{32}$/.test(nonce) && /^[0-9a-f]{64}$/.test(sig) ? { ts, nonce, sig } : null;
}

// ── The pull (publiSH asks, the site answers) ─────────────────────────────────────────────────────

/**
 * Headers for publiSH's signed GET of site `siteKey`'s card. `creditSlugs`: the shop's credited pieces to ask about
 * (checked, unique, the first MAX_CREDIT_SLUGS), signed for the same nonce; none, no extra headers.
 */
export async function signMarketRequest(key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000), creditSlugs: string[] = []): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = newNonce();
  const headers: Record<string, string> = { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, marketRequestMessage('GET', MARKET_PATH, siteKey, ts, nonce)) };
  const list = [...new Set(creditSlugs.filter((x) => SLUG.test(x)))].slice(0, MAX_CREDIT_SLUGS).join(',');
  if (list) Object.assign(headers, { [CREDIT_SLUGS_HEADER]: list, [CREDIT_SIG_HEADER]: await hmac(key, creditSlugsMessage(nonce, list)) });
  return headers;
}

/**
 * The credited slugs a verified pull asks about (on the site, after checkMarketRequest, with that pull's nonce), or
 * null: none asked, a bad signature, a bad slug, or more than MAX_CREDIT_SLUGS (the whole list is then ignored).
 */
export async function readCreditSlugs(req: Request, key: string, nonce: string): Promise<string[] | null> {
  const list = req.headers.get(CREDIT_SLUGS_HEADER);
  const sig = req.headers.get(CREDIT_SIG_HEADER) ?? '';
  if (!list || list.length > MAX_CREDIT_SLUGS * 81 || !/^[0-9a-f]{64}$/.test(sig)) return null;
  if (!constantTimeEqual(sig, await hmac(key, creditSlugsMessage(nonce, list)))) return null;
  const slugs = list.split(',');
  if (slugs.length > MAX_CREDIT_SLUGS || !slugs.every((x) => SLUG.test(x))) return null;
  return [...new Set(slugs)];
}

/**
 * What a verified answer says about the credited slugs publiSH asked about: those still on the shop, or null when it
 * didn't say (a site on older code, a shop behind its Go Live switch): unknown, never "gone". Only asked slugs count.
 */
export function readCreditPieces(raw: unknown, asked: string[]): string[] | null {
  const c = (raw as { creditPieces?: { present?: unknown } } | null)?.creditPieces;
  if (!asked.length || !c || typeof c !== 'object' || !Array.isArray(c.present)) return null;
  const want = new Set(asked);
  return [...new Set(c.present.filter((x): x is string => typeof x === 'string' && want.has(x)))];
}

export type MarketCheck = { ok: true; nonce: string } | { ok: false; why: 'unsigned' | 'bad_query' | 'stale' | 'bad_signature' };

/** Checks a pull's shape, time and signature on the site (the nonce's first use is claimMarketNonce's). */
export async function checkMarketRequest(req: Request, key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<MarketCheck> {
  const s = readSigned(req);
  if (!s) return { ok: false, why: 'unsigned' };
  const url = new URL(req.url);
  if ([...url.searchParams.keys()].length) return { ok: false, why: 'bad_query' };
  if (Math.abs(nowSec - Number(s.ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  const expected = await hmac(key, marketRequestMessage(req.method, url.pathname, siteKey, s.ts, s.nonce));
  return constantTimeEqual(s.sig, expected) ? { ok: true, nonce: s.nonce } : { ok: false, why: 'bad_signature' };
}

export const signMarketResponse = (key: string, nonce: string, body: string) => hmac(key, marketResponseMessage(nonce, body));

export async function checkMarketResponse(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signMarketResponse(key, nonce, body));
}

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> } };
};

/** Records a pull's nonce the first time the site sees it, holding the hour's quota in the same statement. */
export async function claimMarketNonce(db: Db, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM market_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await db
    .prepare('INSERT OR IGNORE INTO market_requests (nonce, seen_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM market_requests) < ?')
    .bind(nonce, nowSec, PER_HOUR)
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM market_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}

// ── Refresh now (the site asks, publiSH pulls) ────────────────────────────────────────────────────

/** Headers for the site's signed POST asking publiSH to pull it again (`why` goes in the query as well). */
export async function signRefreshRequest(key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000), why: RefreshWhy = ''): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = newNonce();
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, refreshMessage('POST', REFRESH_PATH, siteKey, why, ts, nonce)) };
}

export type RefreshRead = { ok: true; site: string; reason: RefreshWhy; ts: string; nonce: string; sig: string } | { ok: false; why: 'unsigned' | 'bad_query' | 'stale' };

/** A refresh ask's shape, site and time, before any key is looked up (publiSH side). */
export function readRefreshRequest(req: Request, nowSec = Math.floor(Date.now() / 1000)): RefreshRead {
  const s = readSigned(req);
  if (!s) return { ok: false, why: 'unsigned' };
  const url = new URL(req.url);
  const site = url.searchParams.get('site') ?? '';
  const keys = [...url.searchParams.keys()];
  const why = url.searchParams.get('why');
  if (!/^[a-z0-9-]{1,63}$/.test(site) || keys.some((k) => k !== 'site' && k !== 'why') || keys.length !== new Set(keys).size) return { ok: false, why: 'bad_query' };
  if (why !== null && why !== 'optout') return { ok: false, why: 'bad_query' };
  if (Math.abs(nowSec - Number(s.ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  return { ok: true, site: resolveSiteKey(site), reason: why ?? '', ...s };
}

export async function checkRefreshSignature(req: Request, key: string, r: { site: string; reason: RefreshWhy; ts: string; nonce: string; sig: string }): Promise<boolean> {
  return constantTimeEqual(r.sig, await hmac(key, refreshMessage(req.method, new URL(req.url).pathname, r.site, r.reason, r.ts, r.nonce)));
}

// ── The card ──────────────────────────────────────────────────────────────────────────────────────

/** A piece as the site sends it: its page is <shop>/piece/<slug>. */
export interface SentPiece {
  name: string;
  priceCents: number | null;
  currency: string;
  photo: string;
  slug: string;
}

/** What a site answers: not listed, or its card. */
export type SentCard =
  | { listed: false }
  | { listed: true; name: string; craft: CraftSlug; town: string; blurb: string; portrait: string; toolsNote: string; shopUrl: string; pieces: SentPiece[] };

/** The card as publiSH keeps it, after readCard: every link checked, the piece links built by publiSH. */
export interface Card {
  name: string;
  craft: CraftSlug;
  town: string;
  blurb: string;
  portrait: string;
  toolsNote: string;
  shopUrl: string;
  pieces: { name: string; priceCents: number | null; currency: string; photo: string; url: string }[];
}

/** Plain text: no control characters, spaces folded, cut to `max`. */
export function plain(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** An https address with a real host, no user, password or port; null otherwise. */
export function safeHttps(v: unknown, max = 600): URL | null {
  if (typeof v !== 'string' || !v || v.length > max) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(u.hostname)) return null;
  return u;
}

/**
 * Reads a verified answer on publiSH. `origins`: the shop's own addresses (its lefthanddev address first, then any
 * domain of its own); the shop link must be one of them, else the first is used, and every piece link is built
 * from it and a checked slug, so a card can only ever send a visitor to the maker's own shop. Photos may be on any
 * https host. Null: not listed, or nothing usable (no craft from the list).
 */
export function readCard(raw: unknown, origins: string[]): Card | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (o.listed !== true || !isCraft(o.craft) || !origins.length) return null;
  const shopGiven = safeHttps(o.shopUrl);
  const shopUrl = shopGiven && origins.includes(shopGiven.origin) ? shopGiven.origin : origins[0];
  const name = plain(o.name, 80);
  if (!name) return null;
  const pieces: Card['pieces'] = [];
  for (const p of Array.isArray(o.pieces) ? o.pieces.slice(0, MAX_PIECES) : []) {
    const x = (p ?? {}) as Record<string, unknown>;
    const photo = safeHttps(x.photo);
    const slug = typeof x.slug === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(x.slug) ? x.slug : null;
    const pieceName = plain(x.name, 80);
    if (!photo || !slug || !pieceName) continue;
    const cents = typeof x.priceCents === 'number' && Number.isInteger(x.priceCents) && x.priceCents >= 0 && x.priceCents <= 100_000_000 ? x.priceCents : null;
    const currency = typeof x.currency === 'string' && /^[A-Z]{3}$/.test(x.currency) ? x.currency : 'USD';
    pieces.push({ name: pieceName, priceCents: cents, currency, photo: photo.href, url: `${shopUrl}/piece/${slug}` });
  }
  return {
    name,
    craft: o.craft,
    town: plain(o.town, 60),
    blurb: plain(o.blurb, 400),
    portrait: safeHttps(o.portrait)?.href ?? '',
    toolsNote: plain(o.toolsNote, 300),
    shopUrl,
    pieces,
  };
}
