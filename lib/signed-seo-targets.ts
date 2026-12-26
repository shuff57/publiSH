// What the SEO tracking job needs to check each month (owner 2026-12-12, "automate now"): for every client with SEO
// tracking ticked on the board, its domain, the competitor watched and its search phrases. Two signed GETs, each with
// a key and a label of its own, so no signature made for one can be used for another:
//
// 1. openSEO's job → publiSH's board: GET /api/publish/seo-targets (app/api/publish/seo-targets).
//    Key: HMAC(PUBLISH_SEO_SECRET, "seo-targets"): from the same master as the results route's per-site keys
//    ("seo-results:<site>"), never equal to any of them. The request signs its label, method, path, time and a one-time
//    nonce; the answer is signed too, bound to that nonce and the exact body.
// 2. publiSH's board → each ticked client site: GET /api/publish/seo-phrases (app/api/publish/seo-phrases).
//    Key: HMAC(the site's report key, "seo-phrases"): each site already holds its report key (REPORT_KEY) and publiSH
//    derives the same from PUBLISH_REPORT_SECRET, so no new secret goes on any site, and the report's own signatures
//    can't be used here. Same shape: label, method, path, site, time, nonce; the answer signed.
// Both refuse a time more than SKEW_SEC off and a nonce seen before. No key or signature is ever logged.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { hmac } from './signed-report';
import { stableSiteKey } from './sites';

export const SEO_TARGETS_PATH = '/api/publish/seo-targets';
export const SEO_PHRASES_PATH = '/api/publish/seo-phrases';
export const SKEW_SEC = 60;
export const H = { ts: 'x-publish-ts', nonce: 'x-publish-nonce', sig: 'x-publish-sig' } as const;

/** The job's key for the targets list, from PUBLISH_SEO_SECRET. */
export const seoTargetsKey = (master: string) => hmac(master, 'seo-targets');
/** A site's key for its phrases, from its report key (the site's REPORT_KEY, or publiSH's siteReportKey for it). */
export const sitePhrasesKey = (reportKey: string) => hmac(reportKey, 'seo-phrases');

const targetsMessage = (method: string, path: string, ts: string, nonce: string) => ['publiSH seo-targets request', method.toUpperCase(), path, ts, nonce].join('\n');
const targetsAnswer = (nonce: string, body: string) => ['publiSH seo-targets answer', nonce, body].join('\n');
const phrasesMessage = (method: string, path: string, siteKey: string, ts: string, nonce: string) => ['publiSH seo-phrases request', method.toUpperCase(), path, stableSiteKey(siteKey), ts, nonce].join('\n');
const phrasesAnswer = (nonce: string, body: string) => ['publiSH seo-phrases answer', nonce, body].join('\n');

const fresh = (nowSec: number) => ({ ts: String(nowSec), nonce: bufferToHex(crypto.getRandomValues(new Uint8Array(16))) });

export type Checked = { ok: true; nonce: string } | { ok: false; why: 'unsigned' | 'stale' | 'bad_signature' };

async function check(req: Request, key: string, message: (ts: string, nonce: string) => string, nowSec: number): Promise<Checked> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  return constantTimeEqual(sig, await hmac(key, message(ts, nonce))) ? { ok: true, nonce } : { ok: false, why: 'bad_signature' };
}

// --- 1. the job asks publiSH --------------------------------------------------------------------------------------

/** Headers for the job's signed GET of the targets list. */
export async function signTargetsRequest(key: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const { ts, nonce } = fresh(nowSec);
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, targetsMessage('GET', SEO_TARGETS_PATH, ts, nonce)) };
}
/** Checks the job's request (the nonce's first use is the caller's). No query is taken. */
export async function checkTargetsRequest(req: Request, key: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Checked> {
  const url = new URL(req.url);
  if (url.search) return { ok: false, why: 'unsigned' };
  return check(req, key, (ts, nonce) => targetsMessage(req.method, url.pathname, ts, nonce), nowSec);
}
export const signTargetsAnswer = (key: string, nonce: string, body: string) => hmac(key, targetsAnswer(nonce, body));
export async function checkTargetsAnswer(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signTargetsAnswer(key, nonce, body));
}

// --- 2. publiSH asks a site ------------------------------------------------------------------------------------------

/** Headers for publiSH's signed GET of site `siteKey`'s phrases. */
export async function signPhrasesRequest(key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<{ headers: Record<string, string>; nonce: string }> {
  const { ts, nonce } = fresh(nowSec);
  return { nonce, headers: { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, phrasesMessage('GET', SEO_PHRASES_PATH, siteKey, ts, nonce)) } };
}
/** Checks publiSH's request on the site (the nonce's first use is the caller's). No query is taken. */
export async function checkPhrasesRequest(req: Request, key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Checked> {
  const url = new URL(req.url);
  if (url.search) return { ok: false, why: 'unsigned' };
  return check(req, key, (ts, nonce) => phrasesMessage(req.method, url.pathname, siteKey, ts, nonce), nowSec);
}
export const signPhrasesAnswer = (key: string, nonce: string, body: string) => hmac(key, phrasesAnswer(nonce, body));
export async function checkPhrasesAnswer(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signPhrasesAnswer(key, nonce, body));
}
