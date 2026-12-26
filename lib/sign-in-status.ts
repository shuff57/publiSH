// Which ways a hosted site can be signed in to, for the owner board (components/owner/OwnerAdmin.tsx) and the site's
// own /login (app/login): LeftHandDev through publiSH's one login page (the site has `publishLogin` and its own
// PUBLISH_HANDOFF_SECRET, lib/auth/handoff.ts, lib/handoff-secret.ts), LeftHandDev with the site's own button (its own
// Rauthy client, AUTH_LHD_ID/SECRET, lib/auth/lefthanddev.ts), and the username and password (on until
// PASSWORD_LOGIN=off, lib/auth/grace.ts). A live site keeps every way it has: the owner's decision of 2026-12-12 is
// LeftHandDev AND passwords.
//
// The board asks each site with `publishLogin` (GET /api/auth/handoff, that site's own secret in the header), the same
// way the login page does (lib/publish-login.ts loginSites: its address or test override, its service binding when
// publiSH has one); a site that doesn't answer is missing its secret, or is down. No Next.js here.
import { siteHandoffSecret, usableMaster } from './handoff-secret';

/** publiSH's one login page: a site without its own LeftHandDev button sends people here, and gets them back. */
export const PUBLISH_LOGIN_PAGE = 'https://publish.lefthanddev.com/login';

/**
 * Where a site's own /login sends "Sign in with LeftHandDev" when it has no button of its own: publiSH's login page,
 * which only ever hands back an ADMIN. So only on a site with no customer accounts (nothing for sale, no classes), and
 * only when publiSH can hand people back (`publishLogin` and its secret). Otherwise nothing (owner, 2026-12-12).
 */
export function publishLoginUrlFor(o: { lhdOwn: boolean; publishLogin?: boolean; handoffSecret: string | null; customers: boolean }): string | undefined {
  return !o.lhdOwn && !o.customers && o.publishLogin && o.handoffSecret ? PUBLISH_LOGIN_PAGE : undefined;
}

/** Whether a site has customer accounts: something for sale, or classes to book. */
export const hasCustomers = (s: { noShop?: boolean; classes?: boolean }) => !s.noShop || Boolean(s.classes);

/** What a site says about itself (its GET /api/auth/handoff). */
export interface SiteSignIn {
  /** Its own "Sign in with LeftHandDev" (its own Rauthy client). */
  lhdOwn: boolean;
  /** Username and password are on (lib/auth/grace.ts). */
  password: boolean;
}

/** What the board learned: the site's answer, or why there is none. */
export type SignInRead = { kind: 'answered'; signIn: SiteSignIn } | { kind: 'no-answer' } | { kind: 'no-secret' } | { kind: 'skipped' };

/** A site's answer, checked: two booleans, nothing else trusted. */
export function parseSignIn(body: unknown): SiteSignIn | null {
  const b = body as { ok?: unknown; signIn?: { lhdOwn?: unknown; password?: unknown } } | null;
  if (!b || b.ok !== true || !b.signIn || typeof b.signIn.lhdOwn !== 'boolean' || typeof b.signIn.password !== 'boolean') return null;
  return { lhdOwn: b.signIn.lhdOwn, password: b.signIn.password };
}

/** One site publiSH can hand off to, as lib/publish-login.ts loginSites lists it. */
export interface LoginTarget {
  key: string;
  base: string;
  binding: { fetch: typeof fetch } | null;
  /** PUBLISH_LOGIN_SITES moved the key: its own handoff value, never the live site's. */
  overrideOrigin?: string;
}

/**
 * Asks each row that opens through the owner handoff (`publishLogin`, not a staging copy) which ways it has: at the
 * address the login page uses for that key (never the row's own), over https or the site's binding, with the site's
 * own secret. 2.5 seconds each, never throws. Rows that aren't asked get null.
 */
export async function readSignIns(
  rows: { key: string; open: 'handoff' | 'link'; staging: boolean }[],
  targets: LoginTarget[],
  master: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
  scoped = false,
): Promise<(SignInRead | null)[]> {
  const asked = (r: (typeof rows)[number]) => r.open === 'handoff' && !r.staging;
  if (!usableMaster(master)) return rows.map((r) => (asked(r) ? scoped && !targets.some((t) => t.key === r.key) ? { kind: 'skipped' } : { kind: 'no-secret' } : null));
  // At most 8 sites at a time, like a sign-in's asks (lib/publish-login.ts).
  const out: PromiseSettledResult<SignInRead | null>[] = [];
  for (let i = 0; i < rows.length; i += 8) out.push(...(await Promise.allSettled(rows.slice(i, i + 8).map(async (r): Promise<SignInRead | null> => {
      if (!asked(r)) return null;
      const t = targets.find((x) => x.key === r.key);
      if (!t && scoped) return { kind: 'skipped' };
      if (!t || (!t.binding && !/^https:\/\//.test(t.base))) return { kind: 'no-answer' };
      const go = t.binding ? t.binding.fetch.bind(t.binding) : fetchImpl;
      const res = await go(`${t.base.replace(/\/$/, '')}/api/auth/handoff`, {
        headers: { 'x-publish-handoff': await siteHandoffSecret(master, r.key, t.overrideOrigin) },
        redirect: 'manual',
        signal: AbortSignal.timeout(2500),
      });
      const signIn = res.ok ? parseSignIn(await res.json().catch(() => null)) : null;
      return signIn ? { kind: 'answered', signIn } : { kind: 'no-answer' };
    }))));
  return out.map((o, i) => (o.status === 'fulfilled' ? o.value : asked(rows[i]) ? { kind: 'no-answer' } : null));
}

/** The board's line for a site: what works, or exactly what's missing. Null for a staging copy. */
export function signInLine(row: { open: 'handoff' | 'link'; staging: boolean }, read: SignInRead | null): { ok: boolean; text: string } | null {
  if (row.staging) return null;
  if (row.open !== 'handoff')
    return { ok: false, text: 'Sign-in: LeftHandDev through publiSH isn’t set up for this site (it has no publishLogin), so “Open admin” goes to its own sign-in page.' };
  if (!read || read.kind === 'no-secret') return { ok: false, text: 'Sign-in: publiSH has no PUBLISH_HANDOFF_SECRET, so it can’t hand anyone to this site.' };
  if (read.kind === 'skipped') return { ok: false, text: 'Sign-in not checked: this site is outside the configured test scope.' };
  if (read.kind === 'no-answer')
    return { ok: false, text: 'Sign-in: LeftHandDev isn’t working yet. The site didn’t answer publiSH: its Worker needs its own PUBLISH_HANDOFF_SECRET (scripts/handoff-secret.mjs), or it’s down.' };
  const lhd = read.signIn.lhdOwn ? 'LeftHandDev (publiSH’s login page and its own button)' : 'LeftHandDev (through publiSH’s login page)';
  return { ok: true, text: `Sign-in: ${lhd} · username and password ${read.signIn.password ? 'on' : 'off'}.` };
}
