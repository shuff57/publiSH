// publiSH's one login page (publish.lefthanddev.com/login): who the owner is goes to every hosted site
// with `publishLogin` (lib/sites.ts), server to server with the shared secret; the site they are an
// admin of answers with a one-time pass (lib/auth/handoff.ts, app/api/auth/handoff). What goes is
// either the email LeftHandDev verified plus its groups (askSitesByLhd, after lib/publish-lhd.ts checked
// the id token) or, during the grace period only (lib/auth/grace.ts), the typed email and password
// (askSites). A password is only passed on, never kept or logged.
//
// How publiSH reaches a site: a service binding named SITE_<KEY> (e.g. SITE_3D4U) when the Worker has
// one, else HTTPS to its address. PUBLISH_LOGIN_SITES ({"3d4u":"https://…"}) points a site somewhere
// else, e.g. its staging copy for a test.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { HANDOFF_SECRET_HEADER, HANDOFF_VISITOR_HEADER } from '@/lib/auth/handoff';
import { loginSiteBases } from '@/lib/publish-login-sites';

interface Fetcher {
  fetch: typeof fetch;
}

export interface PublishLoginEnv {
  PUBLISH_HANDOFF_SECRET?: string;
  PUBLISH_LOGIN_SITES?: string;
  /** The central Rauthy client (lib/publish-lhd.ts). */
  PUBLISH_LHD_ID?: string;
  PUBLISH_LHD_SECRET?: string;
  [binding: string]: unknown;
}

export interface SiteMatch {
  key: string;
  name: string;
  /** Where the owner's browser goes: the site's /login with the pass in its #fragment. */
  url: string;
}

export type LoginAnswer = { ok: true; sites: SiteMatch[] } | { ok: false; throttled?: boolean; unavailable?: boolean };

export function publishLoginEnv(): PublishLoginEnv {
  let cf: PublishLoginEnv = {};
  try {
    cf = getCloudflareContext().env as unknown as PublishLoginEnv;
  } catch {}
  return cf?.PUBLISH_HANDOFF_SECRET ? cf : { ...(process.env as PublishLoginEnv), ...cf };
}

/** The sites an owner can sign in to from publiSH, and where each one is. */
export function loginSites(env: PublishLoginEnv): { key: string; name: string; base: string; binding: Fetcher | null }[] {
  return loginSiteBases(env).map(({ key, name, base, overridden }) => {
    const b = env[`SITE_${key.toUpperCase().replace(/-/g, '_')}`] as Fetcher | undefined;
    // An override (a test against staging) never goes through the binding to the real site.
    const binding = !overridden && b && typeof b.fetch === 'function' ? b : null;
    return { key, name, base, binding };
  });
}

type AskOpts = {
  env?: PublishLoginEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Ask only this site (publiSH's own /admin, "Open admin" on one row). */
  only?: string;
};

/** Asks every site whether this typed email and password are one of its admins (grace period only). */
export function askSites(email: string, password: string, visitorIp: string, opts: AskOpts = {}): Promise<LoginAnswer> {
  return askAll({ email, password }, visitorIp, opts);
}

/**
 * Asks every site whether this email, which LeftHandDev verified (the id token was checked first,
 * lib/publish-lhd.ts), with these LeftHandDev groups, is one of its admins. Each site applies its own
 * admin group and admin list; none ever sees a password.
 */
export function askSitesByLhd(email: string, groups: string[], visitorIp: string, opts: AskOpts = {}): Promise<LoginAnswer> {
  return askAll({ lhd: { email, groups } }, visitorIp, opts);
}

/**
 * Asks every site at once. Only a site's 200 (a match), 401 (no match) and 429 (too many tries)
 * are answers; anything else (a missing secret, an error, a timeout) means it could not be asked, and
 * if no site answered at all the owner hears that, not "wrong password".
 */
async function askAll(payload: object, visitorIp: string, opts: AskOpts): Promise<LoginAnswer> {
  const env = opts.env ?? publishLoginEnv();
  const secret = env.PUBLISH_HANDOFF_SECRET;
  const sites = loginSites(env).filter((s) => !opts.only || s.key === opts.only);
  if (!secret || !sites.length) return { ok: false, unavailable: true };
  const answers = await Promise.all(
    sites.map(async (s) => {
      try {
        const res = await (s.binding ? s.binding.fetch.bind(s.binding) : (opts.fetchImpl ?? fetch))(`${s.base}/api/auth/handoff`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [HANDOFF_SECRET_HEADER]: secret, [HANDOFF_VISITOR_HEADER]: visitorIp },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
          redirect: 'manual',
        });
        if (res.status === 429) return 'throttled' as const;
        if (res.status === 401) return 'no' as const;
        const body = res.status === 200 ? ((await res.json().catch(() => ({}))) as { ok?: boolean; path?: unknown }) : null;
        if (body?.ok && typeof body.path === 'string' && /^\/login#handoff=[0-9a-f]{64}$/.test(body.path)) return { key: s.key, name: s.name, url: s.base + body.path };
        console.error('[publish-login] site could not be asked', s.key, res.status);
        return 'unreachable' as const;
      } catch (e) {
        console.error('[publish-login] site could not be asked', s.key, (e as Error)?.name ?? 'error');
        return 'unreachable' as const;
      }
    })
  );
  const sitesFound = answers.filter((a): a is SiteMatch => typeof a === 'object');
  if (sitesFound.length) return { ok: true, sites: sitesFound };
  if (answers.includes('throttled')) return { ok: false, throttled: true };
  return answers.includes('no') ? { ok: false } : { ok: false, unavailable: true };
}
