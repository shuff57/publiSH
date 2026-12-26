// A client site asks publiSH for its Google Search Console month (lib/search-numbers.ts), for Admin → Report:
// GET /api/publish/search-report?site=<key>&month=YYYY-MM. The numbers live on publiSH's board (its job reads them from
// Google), so the site asks, like SEO tracking's month (lib/signed-seo-report.ts), with its own key and words:
// HMAC(its REPORT_KEY, "search-report"), which publiSH derives the same way from PUBLISH_REPORT_SECRET. No new secret
// on any site, and no other signed request passes for this one. The answer is signed with the same key, bound to the
// request's nonce. Every site on the board may ask (Search Console isn't an add-on); one that isn't in Search Console
// gets { listed: false }. Nothing cached but a minute's memo on the site; nothing logged but a status.
// Relative imports only.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { hmac, H } from './signed-report';
import { stableSiteKey } from './sites';
import { readSeoReportRequest } from './signed-seo-report';
import { readCapped } from './body-size';
import { readSearchMonth, type SearchMonth } from './search-view';

export const SEARCH_REPORT_ANSWER_MAX = 32 * 1024;
export const SEARCH_REPORT_MEMO_MS = 60_000;
export const SEARCH_REPORT_PATH = '/api/publish/search-report';
const DEFAULT_BASE = 'https://publish.lefthanddev.com';
const memo = new Map<string, { at: number; answer: SearchAnswer }>();
/** For tests. */
export const resetSearchReportMemo = () => memo.clear();

export interface SearchAnswer {
  /** The site is in Search Console for its current address. */
  listed: boolean;
  /** The month, or null when it isn't in yet. */
  search: SearchMonth | null;
}
const NONE: SearchAnswer = { listed: false, search: null };

/** A site's key for its Search Console month, from its report key. */
export const siteSearchReportKey = (reportKey: string) => hmac(reportKey, 'search-report');

const requestMessage = (method: string, path: string, siteKey: string, month: string, ts: string, nonce: string) => ['publiSH search-report request', method.toUpperCase(), path, stableSiteKey(siteKey), month, ts, nonce].join('\n');
const answerMessage = (nonce: string, body: string) => ['publiSH search-report answer', nonce, body].join('\n');

export async function signSearchReportRequest(key: string, siteKey: string, month: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, requestMessage('GET', SEARCH_REPORT_PATH, siteKey, month, ts, nonce)) };
}

/** The request's shape, site, month and time (the same query and headers as the SEO report's). */
export const readSearchReportRequest = readSeoReportRequest;

export async function checkSearchReportSignature(req: Request, key: string, r: { site: string; month: string; ts: string; nonce: string; sig: string }): Promise<boolean> {
  return constantTimeEqual(r.sig, await hmac(key, requestMessage(req.method, new URL(req.url).pathname, r.site, r.month, r.ts, r.nonce)));
}

export const signSearchReportAnswer = (key: string, nonce: string, body: string) => hmac(key, answerMessage(nonce, body));

/** This site's Search Console month, asked from publiSH with its own key (site side). Anything wrong reads as not listed. */
export async function fetchSearchMonth(opts: { reportKey: string | null; siteKey: string; month: string; base?: string }, fetcher: typeof fetch = fetch, now = Date.now()): Promise<SearchAnswer> {
  if (!opts.reportKey) return NONE;
  const at = `${opts.siteKey}:${opts.month}`;
  const kept = memo.get(at);
  if (kept && now - kept.at < SEARCH_REPORT_MEMO_MS) return kept.answer;
  const answer = await askSearchMonth({ ...opts, reportKey: opts.reportKey }, fetcher);
  memo.set(at, { at: now, answer });
  return answer;
}

async function askSearchMonth(opts: { reportKey: string; siteKey: string; month: string; base?: string }, fetcher: typeof fetch): Promise<SearchAnswer> {
  try {
    const key = await siteSearchReportKey(opts.reportKey);
    const headers = await signSearchReportRequest(key, opts.siteKey, opts.month);
    const base = (opts.base || DEFAULT_BASE).replace(/\/$/, '');
    const res = await fetcher(`${base}${SEARCH_REPORT_PATH}?site=${encodeURIComponent(stableSiteKey(opts.siteKey))}&month=${opts.month}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(2500) });
    const read = await readCapped(res, SEARCH_REPORT_ANSWER_MAX);
    if (!read.ok) {
      console.error('[search] publiSH’s answer was too large or unreadable');
      return NONE;
    }
    const sig = res.headers.get(H.sig) ?? '';
    if (!res.ok || !/^[0-9a-f]{64}$/.test(sig) || !constantTimeEqual(sig, await signSearchReportAnswer(key, headers[H.nonce], read.text))) {
      console.error('[search] publiSH did not answer the report request', res.status);
      return NONE;
    }
    const got = JSON.parse(read.text) as { listed?: unknown; search?: unknown };
    if (got.listed !== true) return NONE;
    return { listed: true, search: got.search ? readSearchMonth(got.search, opts.month) : null };
  } catch (err) {
    console.error('[search] could not ask publiSH for the report', (err as { name?: string })?.name ?? 'error');
    return NONE;
  }
}
