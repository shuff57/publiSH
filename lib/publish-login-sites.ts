// The hosted sites publiSH's login page and owner admin can sign in to, and where each one is: every
// lib/sites.ts entry with `publishLogin`, at its siteUrl unless PUBLISH_LOGIN_SITES ({"3d4u":"https://…"})
// points it somewhere else (a test against staging). Pure, with relative imports only, so the Worker entry
// (custom-worker.js, via lib/showcase.ts) can use the same list as lib/publish-login.ts.
import { SITES, type SiteKey } from './sites';

export interface LoginSiteBase {
  key: string;
  name: string;
  /** The site's origin plus any path, no trailing slash. */
  base: string;
  /** PUBLISH_LOGIN_SITES moved it (then publiSH never uses the real site's service binding). */
  overridden: boolean;
}

export function loginSiteBases(env: { PUBLISH_LOGIN_SITES?: unknown }): LoginSiteBase[] {
  let override: Record<string, string> = {};
  try {
    override = typeof env.PUBLISH_LOGIN_SITES === 'string' && env.PUBLISH_LOGIN_SITES ? JSON.parse(env.PUBLISH_LOGIN_SITES) : {};
  } catch {}
  return (Object.keys(SITES) as SiteKey[])
    .filter((key) => (SITES[key] as { publishLogin?: boolean }).publishLogin)
    .map((key) => ({ key, name: SITES[key].name, base: (override[key] || SITES[key].legal.siteUrl).replace(/\/$/, ''), overridden: Boolean(override[key]) }));
}

/** Their origins, for the owner admin's form-action (lib/showcase.ts withOwnerAdminHeaders). */
export function loginSiteOrigins(env: { PUBLISH_LOGIN_SITES?: unknown }): string[] {
  const out = new Set<string>();
  for (const s of loginSiteBases(env)) {
    try {
      const u = new URL(s.base);
      if (u.protocol === 'https:') out.add(u.origin);
    } catch {}
  }
  return [...out];
}
