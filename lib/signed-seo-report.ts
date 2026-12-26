// A client site asks publiSH for its SEO tracking month (lib/seo-tracking.ts), for Admin → Report. The results live on
// publiSH's board (the job sends them there), so the site asks: GET /api/publish/seo-report?site=<key>&month=YYYY-MM.
// Private: signed by the site with its SEO report key, HMAC(its REPORT_KEY, "seo-report"), which publiSH derives the
// same way from PUBLISH_REPORT_SECRET. So no new secret goes on any site, and no other signed request (the report, the
// flags, the phrases) can pass for this one: each has its own key or its own words. The answer is signed with the same
// key, bound to the request's nonce. publiSH refuses a bad signature (constant time), a time more than SKEW_SEC off, a
// nonce it has seen, and answers only for a site with SEO tracking ticked. Nothing cached; nothing logged but a status.
// Relative imports only.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { hmac, H, MONTH, SKEW_SEC } from './signed-report';
import { resolveSiteKey, stableSiteKey } from './sites';
import { readSeoPush, type SeoMonth } from './seo-tracking';
import { readCapped } from './body-size';

/** The most publiSH's answer may be (a month is under 16 KB as sent). */
export const SEO_REPORT_ANSWER_MAX = 128 * 1024;
/** How long a site keeps an answer for a month. */
export const SEO_REPORT_MEMO_MS = 60_000;
const memo = new Map<string, { at: number; month: SeoMonth | null }>();
/** For tests. */
export const resetSeoReportMemo = () => memo.clear();

export const SEO_REPORT_PATH = '/api/publish/seo-report';
const DEFAULT_BASE = 'https://publish.lefthanddev.com';

/** A site's key for its SEO report, from its report key. */
export const siteSeoReportKey = (reportKey: string) => hmac(reportKey, 'seo-report');

const requestMessage = (method: string, path: string, siteKey: string, month: string, ts: string, nonce: string) => ['publiSH seo-report request', method.toUpperCase(), path, stableSiteKey(siteKey), month, ts, nonce].join('\n');
const answerMessage = (nonce: string, body: string) => ['publiSH seo-report answer', nonce, body].join('\n');

/** Headers for the site's signed GET of its month. */
export async function signSeoReportRequest(key: string, siteKey: string, month: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, requestMessage('GET', SEO_REPORT_PATH, siteKey, month, ts, nonce)) };
}

export type SeoReportRequest = { ok: true; site: string; month: string; nonce: string; ts: string; sig: string } | { ok: false; why: 'unsigned' | 'bad_query' | 'stale' };

/** The request's shape, site, month and time, before any key is looked up (publiSH side). */
export function readSeoReportRequest(req: Request, nowSec = Math.floor(Date.now() / 1000)): SeoReportRequest {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  const url = new URL(req.url);
  const site = url.searchParams.get('site') ?? '';
  const month = url.searchParams.get('month') ?? '';
  if (!/^[a-z0-9-]{1,63}$/.test(site) || !MONTH.test(month) || [...url.searchParams.keys()].some((k) => k !== 'site' && k !== 'month')) return { ok: false, why: 'bad_query' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  return { ok: true, site: resolveSiteKey(site), month, nonce, ts, sig };
}

/** Checks the signature with the site's SEO report key (publiSH derives it). */
export async function checkSeoReportSignature(req: Request, key: string, r: { site: string; month: string; ts: string; nonce: string; sig: string }): Promise<boolean> {
  return constantTimeEqual(r.sig, await hmac(key, requestMessage(req.method, new URL(req.url).pathname, r.site, r.month, r.ts, r.nonce)));
}

export const signSeoReportAnswer = (key: string, nonce: string, body: string) => hmac(key, answerMessage(nonce, body));

/**
 * This site's SEO tracking month, asked from publiSH with its own key (site side). Null when there is no key, no
 * month yet, or no answer signed for this request: the report then says the results haven't come in.
 */
export async function fetchSeoMonth(opts: { reportKey: string | null; siteKey: string; month: string; base?: string }, fetcher: typeof fetch = fetch, now = Date.now()): Promise<SeoMonth | null> {
  if (!opts.reportKey) return null;
  const at = `${opts.siteKey}:${opts.month}`;
  const kept = memo.get(at);
  if (kept && now - kept.at < SEO_REPORT_MEMO_MS) return kept.month;
  const got = await askSeoMonth(opts, fetcher);
  memo.set(at, { at: now, month: got });
  return got;
}

async function askSeoMonth(opts: { reportKey: string | null; siteKey: string; month: string; base?: string }, fetcher: typeof fetch): Promise<SeoMonth | null> {
  if (!opts.reportKey) return null;
  try {
    const key = await siteSeoReportKey(opts.reportKey);
    const headers = await signSeoReportRequest(key, opts.siteKey, opts.month);
    const base = (opts.base || DEFAULT_BASE).replace(/\/$/, '');
    const res = await fetcher(`${base}${SEO_REPORT_PATH}?site=${encodeURIComponent(stableSiteKey(opts.siteKey))}&month=${opts.month}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(2500) });
    const read = await readCapped(res, SEO_REPORT_ANSWER_MAX);
    if (!read.ok) {
      console.error('[seo] publiSH’s answer was too large or unreadable');
      return null;
    }
    const body = read.text;
    const sig = res.headers.get(H.sig) ?? '';
    if (!res.ok || !/^[0-9a-f]{64}$/.test(sig) || !constantTimeEqual(sig, await signSeoReportAnswer(key, headers[H.nonce], body))) {
      console.error('[seo] publiSH did not answer the report request', res.status);
      return null;
    }
    const got = (JSON.parse(body) as { seo?: unknown }).seo;
    const m = got ? readSeoPush(got, new Date('9999-12-31')) : null;
    return m && m.month === opts.month ? m : null;
  } catch (err) {
    console.error('[seo] could not ask publiSH for the report', (err as { name?: string })?.name ?? 'error');
    return null;
  }
}
