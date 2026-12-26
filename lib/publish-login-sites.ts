// The hosted sites publiSH's login page and owner admin can sign in to, and where each one is: every
// lib/sites.ts entry with `publishLogin`, at its siteUrl, then every site provisioned without a build (the ledger,
// readProvisioned) at its workers.dev address, unless PUBLISH_LOGIN_SITES limits contacts to the 4U3D staging canary.
// Pure, with relative imports only, so the Worker entry
// (custom-worker.js, via lib/showcase.ts) can use the same list as lib/publish-login.ts.
import { resolveSiteKey, SITES, type SiteKey } from './sites';
import { isSafeSiteKey } from './site-config';
import { stagingUrl } from './hosted-stage';
import { STAGING_SHOP_ORIGIN } from './staging-isolation';

export interface LoginSiteBase {
  key: string;
  name: string;
  /** The site's origin plus any path, no trailing slash. */
  base: string;
  /** PUBLISH_LOGIN_SITES moved it (then publiSH never uses the real site's service binding). */
  overridden: boolean;
}

/** A site made without a build (scripts/provision-site.ts): the ledger lists it; its own handoff secret is set at setup. */
export interface ProvisionedSite {
  key: string;
  name: string;
}

type LedgerDb = { prepare: (sql: string) => { all: <T>() => Promise<{ results?: T[] }> } };

/** The isolated canary permits only 4U3D's staging Worker, never another site's Worker. */
export function siteContactScope(env: { PUBLISH_LOGIN_SITES?: unknown }, fallback?: Record<string, unknown>) {
  const raw = env.PUBLISH_LOGIN_SITES === undefined ? fallback?.PUBLISH_LOGIN_SITES : env.PUBLISH_LOGIN_SITES;
  // Absence alone means normal mode. An empty, malformed or non-string binding must never restore live defaults.
  const active = raw !== undefined;
  const entries = new Map<string, unknown>();
  if (active) {
    try {
      const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const pairs = Object.entries(parsed);
        for (const [key, value] of pairs) if (resolveSiteKey(key) === key) entries.set(key, value);
        for (const [key, value] of pairs) if (resolveSiteKey(key) !== key && !entries.has(resolveSiteKey(key))) entries.set(resolveSiteKey(key), value);
      }
    } catch { /* A malformed scope permits no contacts. */ }
  }
  return {
    active,
    base(key: string, normal: string): string | null {
      if (!active) return normal;
      const canonical = resolveSiteKey(key);
      if (canonical !== '4u3d') return null;
      const value = entries.get(canonical);
      if (typeof value !== 'string' || !value) return null;
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || url.origin !== STAGING_SHOP_ORIGIN) return null;
        return url.origin;
      } catch { return null; }
    },
  };
}

/**
 * The provisioned sites publiSH can hand off to, from the ledger (hosted_sites, migration 0063): any key that is not
 * built in, is a safe key, and isn't taken down. Plain SQL so the Worker entry can use it too. A failed read is none.
 */
export async function readProvisioned(db: LedgerDb | null | undefined): Promise<ProvisionedSite[]> {
  if (!db) return [];
  try {
    const { results } = await db.prepare("SELECT site_key, client FROM hosted_sites WHERE status != 'taken_down' ORDER BY site_key").all<{ site_key: string; client: string }>();
    return (results ?? [])
      // An old key of a built-in site (a 3d4u row not yet renamed by migration 0137) is that site, never a provisioned one.
      .filter((r) => isSafeSiteKey(r.site_key) && !Object.prototype.hasOwnProperty.call(SITES, resolveSiteKey(r.site_key)))
      .map((r) => ({ key: r.site_key, name: r.client || r.site_key }));
  } catch {
    return [];
  }
}

export function loginSiteBases(env: { PUBLISH_LOGIN_SITES?: unknown }, provisioned: readonly ProvisionedSite[] = []): LoginSiteBase[] {
  const scope = siteContactScope(env);
  const sites = (Object.keys(SITES) as SiteKey[])
    .filter((key) => (SITES[key] as { publishLogin?: boolean }).publishLogin)
    .map((key): LoginSiteBase => ({ key, name: SITES[key].name, base: SITES[key].legal.siteUrl.replace(/\/$/, ''), overridden: false }))
    .concat(provisioned.map((p) => ({ key: p.key, name: p.name, base: stagingUrl(p.key).replace(/\/$/, ''), overridden: false })));
  if (!scope.active) return sites;
  return sites.flatMap((s) => {
    const base = scope.base(s.key, s.base);
    return base ? [{ ...s, base, overridden: true }] : [];
  });
}

/** Their origins, for the owner admin's form-action (lib/showcase.ts withOwnerAdminHeaders). */
export function loginSiteOrigins(env: { PUBLISH_LOGIN_SITES?: unknown }, provisioned: readonly ProvisionedSite[] = []): string[] {
  const out = new Set<string>();
  for (const s of loginSiteBases(env, provisioned)) {
    try {
      const u = new URL(s.base);
      if (u.protocol === 'https:') out.add(u.origin);
    } catch {}
  }
  return [...out];
}

// A choice on publiSH's login page is only ever a link to a site's own /login with its one-time pass, at one of the
// sites publiSH hands off to. Checked on the server, so the list of sites is never sent to a browser (#101 review).
const CHOICE_URL = /^https:\/\/[a-z0-9.-]+(:\d+)?\/login#handoff=[0-9a-f]{64}$/;
export const choiceAllowed = (url: unknown, siteOrigins: readonly string[]): url is string => {
  if (typeof url !== 'string' || !CHOICE_URL.test(url)) return false;
  try {
    return siteOrigins.includes(new URL(url).origin);
  } catch {
    return false;
  }
};

/** Several sites to choose from, carried from LeftHandDev's way back to /login in a short HttpOnly cookie. */
export const CHOICES_COOKIE = '__Host-publish_choices';
export const CHOICES_MAX_AGE = 120;

export interface SiteChoice {
  name: string;
  url: string;
}

const b64u = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The Set-Cookie value carrying the choices (or clearing them with an empty list). */
export const choicesCookie = (choices: SiteChoice[]) =>
  `${CHOICES_COOKIE}=${choices.length ? b64u(JSON.stringify(choices)) : ''}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${choices.length ? CHOICES_MAX_AGE : 0}`;

/**
 * The most a choices cookie may be. Browsers silently drop a cookie over about 4 KB (#101 review: about 18 sites), so a
 * longer list isn't sent at all: the login page says so instead.
 */
export const CHOICES_MAX_BYTES = 3800;
export const choicesFit = (cookie: string) => new TextEncoder().encode(cookie).length <= CHOICES_MAX_BYTES;

/**
 * Clears the choices once /login has shown them (custom-worker.js): live pass links don't sit in the browser for the
 * rest of the two minutes, and a reload doesn't show them again (#101 review). Only on a request that carried one.
 */
export function withChoicesCleared(request: Request, res: Response): Response {
  if (new URL(request.url).pathname !== '/login' || !(request.headers.get('cookie') ?? '').includes(`${CHOICES_COOKIE}=`)) return res;
  const out = new Response(res.body, res);
  out.headers.append('set-cookie', choicesCookie([]));
  return out;
}

/** The choices in a cookie value, each checked against the sites publiSH hands off to; anything else is dropped. */
export function readChoices(value: string | undefined, siteOrigins: readonly string[]): SiteChoice[] {
  if (!value || !/^[A-Za-z0-9_-]{1,8000}$/.test(value)) return [];
  try {
    const p = value.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(p + '='.repeat((4 - (p.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const list = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((c): c is SiteChoice => !!c && typeof c === 'object' && typeof (c as SiteChoice).name === 'string' && choiceAllowed((c as SiteChoice).url, siteOrigins))
      .slice(0, 50)
      .map((c) => ({ name: c.name.slice(0, 80), url: c.url }));
  } catch {
    return [];
  }
}
