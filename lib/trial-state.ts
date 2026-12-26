// A free-trial site (wrangler var TRIAL = "live") asks publiSH whether it should still be showing, and
// shows a plain "this preview has ended" page when the owner has paused or taken it down. Asked at most
// once a minute (the edge keeps the answer). If publiSH can't be reached, or answers anything odd, the
// site stays up: the check can fail, but it never takes a site down by mistake. Nothing is deleted.
import type { SiteState } from './trials';
import { cleanDomain } from './site-domain';
import { stableSiteKey } from './sites';

const DEFAULT_BASE = 'https://publish.lefthanddev.com';
export const SITE_STATUS_CACHE_SECONDS = 60;

/**
 * What publiSH says about this site: open, paused or down, and (for a site whose stage is chosen on the owner
 * board, lib/site-stage.ts) its stage. `answered` is false when publiSH couldn't be asked: the state is then
 * open and the stage null, so a failure never takes a site down or changes its stage.
 */
export interface SiteStatus {
  state: SiteState;
  stage: 'preview' | 'trial' | 'live' | null;
  /** The site's own domain in use, and one verified but not in use yet (lib/site-domain.ts). Null when none or not answered. */
  domain: string | null;
  domainExpiresAt?: number;
  waiting: string | null;
  serveWaiting?: boolean;
  serving?: string;
  answered: boolean;
}

export async function siteStatus(env: { TRIAL_STATUS_URL?: string }, key: string, fetchImpl: typeof fetch = fetch): Promise<SiteStatus> {
  const none: SiteStatus = { state: 'open', stage: null, domain: null, waiting: null, answered: false };
  try {
    const base = (env.TRIAL_STATUS_URL || DEFAULT_BASE).replace(/\/$/, '');
    const res = await fetchImpl(`${base}/api/publish/trial-status?site=${encodeURIComponent(stableSiteKey(key))}`, {
      signal: AbortSignal.timeout(1500),
      // Cloudflare's edge cache, so a busy site doesn't ask on every page.
      cf: { cacheTtl: SITE_STATUS_CACHE_SECONDS, cacheEverything: true },
    } as RequestInit);
    if (!res.ok) {
      // Failing open is deliberate, but silent it would hide a pause that never works: say so in the Worker's logs.
      console.error('[pause] publiSH did not answer the status check; leaving the site up', res.status);
      return none;
    }
    const body = (await res.json()) as { state?: unknown; stage?: unknown; domain?: unknown; domainExpiresAt?: unknown; waiting?: unknown; serveWaiting?: unknown; serving?: unknown };
    const state = body.state === 'paused' || body.state === 'down' ? body.state : 'open';
    const stage = body.stage === 'preview' || body.stage === 'trial' || body.stage === 'live' ? body.stage : null;
    // Only a clean client hostname is taken (never ours, never a URL), so an odd answer can't send visitors anywhere.
    const domain = cleanDomain(body.domain);
    const waiting = cleanDomain(body.waiting);
    const serving = cleanDomain(body.serving);
    const expiry = typeof body.domainExpiresAt === 'number' && Number.isFinite(body.domainExpiresAt) ? { domainExpiresAt: body.domainExpiresAt } : {};
    return { state, stage, domain, waiting, ...expiry, ...(serving ? { serving } : {}), ...(body.serveWaiting === true ? { serveWaiting: true } : {}), answered: true };
  } catch (err) {
    console.error('[pause] could not ask publiSH for the status; leaving the site up', (err as { name?: string })?.name ?? 'error');
    return none;
  }
}

/** Only open, paused or down (a site that doesn't take its stage from publiSH). */
export async function trialState(env: { TRIAL_STATUS_URL?: string }, key: string, fetchImpl: typeof fetch = fetch): Promise<SiteState> {
  return (await siteStatus(env, key, fetchImpl)).state;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The page a paused or taken-down site shows, instead of its public pages. A free trial says it has ended;
 * a paying customer's site (lib/site-pause.ts) says it is unavailable for now, to the visitors of that
 * business, and points the site's own owner to their admin, which still works.
 */
export function endedResponse(state: 'paused' | 'down', name: string, kind: 'trial' | 'customer' = 'trial'): Response {
  const [title, text] =
    kind === 'trial'
      ? ['This preview has ended', `${esc(name)} was a free trial, and it has finished. Nothing has been deleted: if you would like to carry on, get in touch and it can be switched back on.`]
      : [`${esc(name)} is unavailable for now`, 'Please check back soon. If this is your site, you can still <a href="/admin">sign in to your admin</a>.'];
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(name)}</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;line-height:1.5"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body></html>`;
  return new Response(body, {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': state === 'paused' ? '86400' : '604800', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}
