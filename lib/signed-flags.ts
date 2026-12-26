// A client site asks publiSH for its own Marketing settings (the add-ons the owner switched on, and the board's report
// switch), for the to-do list on Admin → Report. Private: they are NOT in the public status check
// (app/api/publish/trial-status). The site signs the request with its own report key (REPORT_KEY, lib/signed-report.ts)
// and publiSH signs the answer with the same key, bound to the request's one-time nonce. So only the site itself, or
// publiSH, can read them.
//
// The other way round from the report (publiSH asks the site there), with the same per-site key, so its own words open
// each message ("publiSH flags request", "publiSH flags answer"): a signature from one can never pass as the other.
// publiSH refuses a bad signature (constant time), a time more than SKEW_SEC off, a site not on the board, and a nonce
// it has seen (flags_requests, migration 0085). Nothing is cached anywhere: no edge cache, no-store.
//
// On the site the answer is kept a minute per Worker; if publiSH can't be asked, the last answer is kept, and a cold
// Worker shows no add-on items (the list never fails because of this). A site with no REPORT_KEY never asks.
//
// Relative imports only.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { hmac, H, SKEW_SEC } from './signed-report';
import { resolveSiteKey, stableSiteKey } from './sites';
import { isAddon, MAX_MAIL_CAP, MAX_MAIL_DAY_BUDGET, NO_FLAGS, type MarketingFlags } from './marketing-todo-items';

export const FLAGS_PATH = '/api/publish/marketing-flags';
const DEFAULT_BASE = 'https://publish.lefthanddev.com';

export const flagsRequestMessage = (method: string, path: string, siteKey: string, ts: string, nonce: string) =>
  ['publiSH flags request', method.toUpperCase(), path, stableSiteKey(siteKey), ts, nonce].join('\n');
export const flagsResponseMessage = (nonce: string, body: string) => ['publiSH flags answer', nonce, body].join('\n');

/** Headers for the site's signed GET of its own flags. */
export async function signFlagsRequest(key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, flagsRequestMessage('GET', FLAGS_PATH, siteKey, ts, nonce)) };
}

export type FlagsCheck = { ok: true; nonce: string; site: string } | { ok: false; why: 'unsigned' | 'bad_query' | 'stale' | 'bad_signature' };

/** The request's shape, site and time, before any key is looked up (publiSH side). */
export function readFlagsRequest(req: Request, nowSec = Math.floor(Date.now() / 1000)): FlagsCheck & { ts?: string; sig?: string } {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  const url = new URL(req.url);
  const site = url.searchParams.get('site') ?? '';
  if (!/^[a-z0-9-]{1,63}$/.test(site) || [...url.searchParams.keys()].some((k) => k !== 'site')) return { ok: false, why: 'bad_query' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  return { ok: true, nonce, site: resolveSiteKey(site), ts, sig };
}

/** Checks the signature with the site's key (publiSH derives it: siteReportKey). */
export async function checkFlagsSignature(req: Request, key: string, site: string, ts: string, nonce: string, sig: string): Promise<boolean> {
  return constantTimeEqual(sig, await hmac(key, flagsRequestMessage(req.method, new URL(req.url).pathname, site, ts, nonce)));
}

export const signFlagsResponse = (key: string, nonce: string, body: string) => hmac(key, flagsResponseMessage(nonce, body));

type Db = {
  prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> } };
};

/** Records a nonce the first time it is seen (publiSH side). False: seen before. */
export async function claimFlagsNonce(db: Db, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  await db.prepare('DELETE FROM flags_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await db.prepare('INSERT OR IGNORE INTO flags_requests (nonce, seen_at) VALUES (?, ?)').bind(nonce, nowSec).run()) as { meta?: { changes?: number } };
  return !!res?.meta?.changes;
}

/** The answer's body: add-on names when on, `report: "off"` when the board switched it off. */
export const flagsBody = (f: MarketingFlags) =>
  JSON.stringify({ addons: f.addons, ...(f.boardReportOff ? { report: 'off' } : {}), ...(f.mailCap !== undefined ? { mailCap: f.mailCap } : {}), ...(f.mailDay !== undefined ? { mailDay: f.mailDay } : {}), ...(f.mailHourFor ? { mailHourFor: f.mailHourFor } : {}), ...(f.mailDayFor ? { mailDayFor: f.mailDayFor } : {}), ...(f.mailReady ? { mailReady: f.mailReady } : {}), ...(f.mailClosed ? { mailClosed: true } : {}), ...(f.mailUnchecked ? { mailUnchecked: true } : {}) });

/** A mail domain as the board stores it: lower case, dotted, letters, digits and hyphens. */
const MAIL_DOMAIN = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Reads a verified answer: only known add-on names, once each; a mail cap (this site's share) only as a whole number from 0 to MAX_MAIL_CAP; a records-green mail domain only as a plain domain. */
export function readFlags(raw: unknown): MarketingFlags {
  const o = (raw ?? {}) as { addons?: unknown; report?: unknown; mailCap?: unknown; mailDay?: unknown; mailHourFor?: unknown; mailDayFor?: unknown; mailReady?: unknown; mailClosed?: unknown; mailUnchecked?: unknown };
  const hourFor = typeof o.mailHourFor === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(o.mailHourFor) ? o.mailHourFor : undefined;
  const dayFor = typeof o.mailDayFor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.mailDayFor) ? o.mailDayFor : undefined;
  const day = typeof o.mailDay === 'number' && Number.isInteger(o.mailDay) && o.mailDay >= 0 && o.mailDay <= MAX_MAIL_DAY_BUDGET ? o.mailDay : undefined;
  const cap = typeof o.mailCap === 'number' && Number.isInteger(o.mailCap) && o.mailCap >= 0 && o.mailCap <= MAX_MAIL_CAP ? o.mailCap : undefined;
  return { addons: Array.isArray(o.addons) ? [...new Set(o.addons.filter(isAddon))] : [], boardReportOff: o.report === 'off', ...(cap !== undefined ? { mailCap: cap } : {}), ...(day !== undefined ? { mailDay: day } : {}), ...(hourFor ? { mailHourFor: hourFor } : {}), ...(dayFor ? { mailDayFor: dayFor } : {}), ...(typeof o.mailReady === 'string' && MAIL_DOMAIN.test(o.mailReady) ? { mailReady: o.mailReady } : {}), ...(o.mailClosed === true ? { mailClosed: true } : {}), ...(o.mailUnchecked === true ? { mailUnchecked: true } : {}) };
}

/** How long one Worker reuses an answer. */
export const FLAGS_MEMO_MS = 60_000;
let memo: { at: number; flags: MarketingFlags } | null = null;
let last: MarketingFlags | null = null;
/** When this Worker last had a verified answer (0: never). Sending treats an old one as no answer (lib/campaign-run.ts). */
let lastAt = 0;
export const flagsAnsweredAt = () => lastAt;
/** How many verified answers this Worker has had: a call that raised it got a fresh one (not the last one held). */
let answers = 0;
export const flagsAnswerCount = () => answers;

/** For tests. */
export function resetFlagsMemo() {
  memo = null;
  last = null;
  lastAt = 0;
}

/**
 * This site's Marketing settings, asked from publiSH with its own key (site side). No key, no answer, or an answer not
 * signed for this request: the last answer this Worker had, else none switched on.
 */
export async function fetchOwnFlags(
  opts: { key: string | null; siteKey: string; base?: string; fresh?: boolean },
  now = Date.now(),
  fetcher: typeof fetch = fetch
): Promise<MarketingFlags> {
  if (!opts.key) return NO_FLAGS;
  // `fresh`: the campaign run's ask, never answered from the memo (an answer held from :59 is stamped for the hour before).
  if (!opts.fresh && memo && now - memo.at < FLAGS_MEMO_MS) return memo.flags;
  let flags = last ?? NO_FLAGS;
  try {
    // Signed with the real clock (publiSH checks it against its own); `now` is only for the memo.
    const headers = await signFlagsRequest(opts.key, opts.siteKey);
    const base = (opts.base || DEFAULT_BASE).replace(/\/$/, '');
    const res = await fetcher(`${base}${FLAGS_PATH}?site=${encodeURIComponent(stableSiteKey(opts.siteKey))}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(1500) });
    const body = await res.text();
    const sig = res.headers.get(H.sig) ?? '';
    if (res.ok && /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signFlagsResponse(opts.key, headers[H.nonce], body))) {
      flags = readFlags(JSON.parse(body));
      last = flags;
      lastAt = now;
      answers++;
    } else {
      console.error('[marketing] publiSH did not answer the flags request', res.status);
    }
  } catch (err) {
    console.error('[marketing] could not ask publiSH for the flags', (err as { name?: string })?.name ?? 'error');
  }
  memo = { at: now, flags };
  return flags;
}
