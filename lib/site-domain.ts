// A client site at its own domain (docs/custom-domains-design.md), on the site's Worker. publiSH's board says which
// domain is the site's (lib/site-stage.ts reads it with the stage), and this file decides, per request, what each
// host may do. It is the one place that decides: the forwarder (workers/publish-domains) only hands a verified
// domain's requests to this Worker and never redirects, so the two can never disagree and bounce a visitor.
//
//   the site's lefthanddev address   served; once the domain is in use, a page visit there goes on to the domain (302,
//                                    never 301: a site can go back, and browsers keep 301s). Never /api/* (webhooks,
//                                    the board's signed calls, trial-status) and never sign-in.
//   the domain in use                served, except sign-in, which goes to the lefthanddev address: AUTH_URL, the
//                                    LeftHandDev login callback and the session cookies all live there.
//   a domain verified but not in use yet (the site hasn't been live since): goes to the lefthanddev address.
//   any other host                   refused (421), so a domain routed here by mistake never shows this site.
//
// Runs in the Worker entry, outside Next.js: relative imports only.
import { isClientHostname } from './custom-domains';

/** What publiSH says about this site's domain. */
export interface SiteDomainInfo {
  /** The domain in use: the site's address, in every stage. */
  domain: string | null;
  /** Verified, waiting for the site to be live: it forwards to the lefthanddev address until then. */
  waiting: string | null;
}

export const NO_DOMAIN: SiteDomainInfo = { domain: null, waiting: null };

/** A hostname from publiSH, taken only when it is a clean client hostname (never ours, never a URL). */
export const cleanDomain = (v: unknown): string | null => (isClientHostname(v) ? v : null);

/** Sign-in and everything that needs its session: kept on the lefthanddev address. */
const SIGN_IN = /^\/(admin|login|signup|forgot-password|reset-password|account|orders|builder|api\/auth)(\/|$)/;
export const isSignInPath = (path: string) => SIGN_IN.test(path);

/**
 * Read on every page by the session provider in the root layout. On the domain they answer themselves (no session
 * cookie there, so no session): sent to the other address, the browser would block the answer on every page.
 */
const SESSION_READS = new Set(['/api/auth/session', '/api/auth/csrf', '/api/auth/providers']);

/** Never forwarded from the lefthanddev address: the API (webhooks, signed calls, status checks) and the build's files. */
const STAYS = /^\/(api|_next)(\/|$)/;

/** A local run (wrangler dev): always served, it can't be a misrouted domain. */
const isLocal = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);

const go = (request: Request, host: string) => {
  const to = new URL(request.url);
  to.protocol = 'https:';
  to.host = host;
  to.port = '';
  // The browser keeps the visitor's #fragment across a redirect by itself.
  to.hash = '';
  // A form or an API call keeps its method (307); a page visit is a plain 302.
  return new Response(null, { status: request.method === 'GET' || request.method === 'HEAD' ? 302 : 307, headers: { location: to.href, 'cache-control': 'no-store' } });
};

/**
 * What this request gets: null to serve it, or the redirect or refusal to send instead. `home` is the site's own
 * lefthanddev host (lib/sites.ts legal.siteUrl, never the domain).
 */
export function routeHost(request: Request, home: string, info: SiteDomainInfo): Response | null {
  const url = new URL(request.url);
  const host = url.host.toLowerCase();
  const path = url.pathname;
  if (isLocal(host)) return null;
  if (host === home.toLowerCase()) {
    if (info.domain && !STAYS.test(path) && !isSignInPath(path)) return go(request, info.domain);
    return null;
  }
  if (info.domain && host === info.domain) return isSignInPath(path) && !(request.method === 'GET' && SESSION_READS.has(path)) ? go(request, home) : null;
  if (info.waiting && host === info.waiting) return go(request, home);
  return new Response('This address is not connected to this site.', { status: 421, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

declare global {
  var __SITE_DOMAIN__: string | undefined;
}

/** Set once per request by the Worker entry: the domain in use, or none. */
export function setSiteDomain(domain: string | null): void {
  globalThis.__SITE_DOMAIN__ = domain ?? undefined;
}

/** The site's public address right now: https://<domain> once one is in use, else null (the lefthanddev one stands). */
export function siteDomainUrl(): string | null {
  const d = globalThis.__SITE_DOMAIN__;
  return d ? `https://${d}` : null;
}
