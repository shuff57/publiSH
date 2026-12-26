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
//   this Worker's own version preview  served as it is, no redirects (<8 hex>-<worker>.<account>.workers.dev: the one-off
//                                    address an upload makes, so a build is checked before it is promoted).
//   any other host                   refused (421), so a domain routed here by mistake never shows this site.
//
// Runs in the Worker entry, outside Next.js: relative imports only.
import { isClientHostname, readHostname } from './custom-domains';
import { ICON_PATHS } from './site-icons';

/** What publiSH says about this site's domain. */
export interface SiteDomainInfo {
  /** The domain in use: the site's address, in every stage. */
  domain: string | null;
  /** Verified, waiting for the site to be live: it forwards to the lefthanddev address until then. */
  waiting: string | null;
  serveWaiting?: boolean;
  /** A hostname the Worker can serve without making it canonical or redirecting visitors to it. */
  serving?: string;
  /** A previously active domain still accepted as a public origin while the redirect is off. */
  originHost?: string;
}

export const NO_DOMAIN: SiteDomainInfo = { domain: null, waiting: null };

/**
 * Domains on publiSH's own zone a site may be served at (lib/sites.ts publicDomain): the client-domain flow refuses our
 * own names (lib/custom-domains.ts), so such a site's address is fixed in its built-in config instead. Today only the
 * platform's own LeftHandDev site, at lefthanddev.com (owner, 2026-12-12: the pilot publiSH website).
 */
export const PUBLIC_DOMAINS = ['lefthanddev.com'] as const;

/**
 * The platform's own site's address is fixed while PUBLIC_DOMAIN names that address exactly. Other sites
 * keep the board's answer. An active platform address takes precedence over any conflicting board response.
 */
export function withPublicDomain(info: SiteDomainInfo, env: { PUBLIC_DOMAIN?: unknown }, cfg: { publicDomain?: unknown }): SiteDomainInfo {
  const d = cfg.publicDomain;
  if (typeof d !== 'string' || !(PUBLIC_DOMAINS as readonly string[]).includes(d) || env.PUBLIC_DOMAIN !== d) return info;
  return { domain: d, waiting: null };
}

/**
 * The host the admin names as the site's address: the site's own domain (a client's domain, one of PUBLIC_DOMAINS, or
 * the site's name under one, like your-site.example.com, which is the address its visitors type), else ''. A workers.dev
 * or pages.dev staging copy means nothing to the owner and buries the page path, so the admin shows the path alone there
 * and keeps the full address on the link and its tooltip.
 */
export function ownDomainHost(origin: string | null | undefined): string {
  if (!origin) return '';
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return '';
  }
  const ours = (PUBLIC_DOMAINS as readonly string[]).some((d) => host === d || host.endsWith(`.${d}`));
  return isClientHostname(host) || ours ? host : '';
}

/**
 * A hostname from publiSH, taken only when it is a clean client hostname (never ours, never a URL). Strict on purpose:
 * this is what a site's Worker trusts as its domain, so it is never loosened. What the owner types goes through
 * readDomainInput below instead.
 */
export const cleanDomain = (v: unknown): string | null => (isClientHostname(v) ? v : null);

/** Why a typed domain was refused, for the board's hint. `code` is the route's error code (lib/custom-domains.ts). */
export type DomainRefusal = { refused: 'domain_bad' | 'domain_own'; why: 'empty' | 'spaces' | 'email' | 'ip' | 'local' | 'not_domain' | 'own'; /** For an email address: the domain after its @, when that reads as one. */ suggest?: string };

/**
 * What the owner typed or pasted into the board's domain box, read the way they meant it: the one reader the box (live,
 * components/owner/DomainField.tsx) and the board's route (app/api/publish/owner/domain) both use, so they never
 * disagree. It tidies what people paste around an address (quotes, <…>, a trailing comma or full stop) and hands the
 * rest to lib/custom-domains.ts readHostname, which takes off the scheme, path, query, port, trailing dot and case and
 * turns a name in another script into its xn-- form. Refused: nothing typed, spaces inside, an email address (its
 * domain is suggested, never taken: it may be gmail.com), an IP address, localhost, our own addresses, anything else
 * that isn't a hostname.
 */
export function readDomainInput(raw: unknown): { host: string } | DomainRefusal {
  let s = String(raw ?? '').trim();
  // Wrapped the way chat and email apps copy it: "…", '…', <…>, (…), and punctuation after it.
  for (let i = 0; i < 3; i++) s = s.replace(/[,;!.]+$/, '').replace(/^["'“‘<(]+|["'”’>)]+$/g, '').trim();
  if (!s) return { refused: 'domain_bad', why: 'empty' };
  if (/\s/.test(s)) return { refused: 'domain_bad', why: 'spaces' };
  const lower = s.toLowerCase().replace(/^mailto:/, '');
  const email = /^[^@/:]+@([^@/?#]+)$/.exec(lower);
  if (email) {
    const read = readHostname(email[1]);
    return { refused: 'domain_bad', why: 'email', ...('host' in read ? { suggest: read.host } : {}) };
  }
  const host = lower.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0];
  if (/^\[.*\]/.test(host) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?\.?$/.test(host)) return { refused: 'domain_bad', why: 'ip' };
  if (/^localhost(:\d+)?\.?$/.test(host) || /\.localhost(:\d+)?\.?$/.test(host)) return { refused: 'domain_bad', why: 'local' };
  const read = readHostname(s);
  if ('host' in read) return read;
  return read.refused === 'domain_own' ? { refused: 'domain_own', why: 'own' } : { refused: 'domain_bad', why: 'not_domain' };
}

/**
 * What the board's domain box says under it as the owner types: the host it will set up when that differs from what is
 * in the box, or why it isn't one. '' when the box is empty or already holds exactly the clean host.
 */
export function domainHint(raw: string): { text: string; bad: boolean } {
  if (!raw.trim()) return { text: '', bad: false };
  const read = readDomainInput(raw);
  if ('host' in read) return { text: read.host === raw.trim() ? '' : `We’ll set up ${read.host}.`, bad: false };
  const text: Record<DomainRefusal['why'], string> = {
    empty: '',
    spaces: 'That doesn’t look like a web address: it has spaces in it. Paste just the address, like www.example.com.',
    email: read.suggest ? `That’s an email address. If their website is at ${read.suggest}, type that (or www.${read.suggest}).` : 'That’s an email address, not a web address. Type their website’s address, like www.example.com.',
    ip: 'That’s an IP address. Type their domain name instead, like www.example.com.',
    local: 'That’s this computer’s own address (localhost), not their domain.',
    not_domain: 'That doesn’t look like a web address. Write it like www.example.com or example.com.',
    own: 'That’s one of our own addresses (lefthanddev.com, workers.dev), not their domain.',
  };
  return { text: text[read.why], bad: true };
}

/** Sign-in and everything that needs its session: kept on the lefthanddev address. */
const SIGN_IN = /^\/(admin|login|signup|forgot-password|reset-password|account|orders|builder|api\/auth)(\/|$)/;
export const isSignInPath = (path: string) => SIGN_IN.test(path);

/**
 * Read on every page by the session provider in the root layout. On the domain they answer themselves (no session
 * cookie there, so no session): sent to the other address, the browser would block the answer on every page.
 */
const SESSION_READS = new Set(['/api/auth/session', '/api/auth/csrf', '/api/auth/providers']);

/**
 * Never forwarded from the lefthanddev address: the API (webhooks, signed calls, status checks), the build's files, and
 * the tab icons (lib/site-icons.ts ICON_PATHS), which the admin's own pages there link too.
 */
const STAYS = /^\/(api|_next)(\/|$)/;
const STAYING_ICONS = new Set(Object.values(ICON_PATHS));

/** A local run (wrangler dev): always served, it can't be a misrouted domain. */
const isLocal = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);

/**
 * This Worker's own version preview: "<first 8 hex of the version id>-<worker name>.<account subdomain>.workers.dev".
 * Cloudflare only routes that name to this Worker, and a client hostname can never be on workers.dev
 * (lib/custom-domains.ts), so it can't be a misrouted domain. Another Worker's preview never matches.
 */
export function isOwnVersionPreview(host: string, worker: string | undefined): boolean {
  if (!worker || !/^[a-z0-9-]+$/.test(worker)) return false;
  const m = /^[0-9a-f]{8}-(.+)\.[a-z0-9-]+\.workers\.dev$/.exec(host);
  return !!m && m[1] === worker;
}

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
 * lefthanddev host (lib/sites.ts legal.siteUrl, never the domain); `worker` is this Worker's name, for its version
 * previews (a client site's Worker is "<key>-staging", scripts/new-site.mjs).
 */
export function routeHost(request: Request, home: string, info: SiteDomainInfo, worker?: string): Response | null {
  const url = new URL(request.url);
  const host = url.host.toLowerCase();
  const path = url.pathname;
  if (isLocal(host)) return null;
  if (isOwnVersionPreview(host, worker)) return null;
  if (host === home.toLowerCase()) {
    if (info.domain && !STAYS.test(path) && !STAYING_ICONS.has(path) && !isSignInPath(path)) return go(request, info.domain);
    return null;
  }
  if (host === info.domain || host === info.serving || (host === info.waiting && info.serveWaiting)) {
    return isSignInPath(path) && !(request.method === 'GET' && SESSION_READS.has(path)) ? go(request, home) : null;
  }
  if (host === info.waiting) return go(request, home);
  return new Response('This address is not connected to this site.', { status: 421, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

declare global {
  var __SITE_DOMAIN__: string | undefined;
  var __SITE_DOMAIN_ORIGIN__: string | undefined;
}

/** Set once per request by the Worker entry: the domain in use, or none. */
export function setSiteDomain(domain: string | null, originHost?: string): void {
  globalThis.__SITE_DOMAIN__ = domain ?? undefined;
  globalThis.__SITE_DOMAIN_ORIGIN__ = domain ?? originHost;
}

/** The site's public address right now: https://<domain> once one is in use, else null (the lefthanddev one stands). */
export function siteDomainUrl(): string | null {
  const d = globalThis.__SITE_DOMAIN__;
  return d ? `https://${d}` : null;
}

/** The shop domain accepted by public write routes, including while its redirect is off. */
export function siteDomainOriginUrl(): string | null {
  const host = globalThis.__SITE_DOMAIN_ORIGIN__;
  return host ? `https://${host}` : null;
}
