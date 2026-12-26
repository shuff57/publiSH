// publiSH's own admin (publish.lefthanddev.com/admin, showcase Worker only): for the platform owner, and
// nobody else. The only way in is "Log in with LeftHandDev" started FROM /admin: the state cookie carries
// that intent (lib/publish-lhd.ts, never the callback's query), the ID token is verified, and its groups
// must contain the platform owner group (PUBLISH_OWNER_GROUP, else `publish-owner`). Then this file mints
// a short owner session cookie. The email + password step (app/api/publish/login) never reaches it.
//
// The session is signed with its OWN secret, PUBLISH_OWNER_SESSION_SECRET (32+ characters,
// `wrangler secret put PUBLISH_OWNER_SESSION_SECRET --env showcase`). Never PUBLISH_HANDOFF_SECRET: every
// hosted site holds that one, so any of them could forge an owner session. Without it /admin says it is
// not set up. Rotating it signs every owner out at once.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { platformOwnerGroup } from '@/lib/auth/lefthanddev';

import { ownerSecretFrom } from './owner-session';
// The cookie itself (signing, reading) lives in lib/owner-session.ts, so the Worker entry can check it too.
export { OWNER_COOKIE, OWNER_SESSION_SEC, ownerSessionCookie, clearOwnerCookie, readOwnerSession, type OwnerSession } from './owner-session';
import { readOwnerSession, type OwnerSession } from './owner-session';

type Env = Record<string, unknown>;


export function ownerEnv(): Env {
  let cf: Env = {};
  try {
    cf = getCloudflareContext().env as unknown as Env;
  } catch {}
  return { ...(process.env as Env), ...Object.fromEntries(Object.entries(cf ?? {}).filter(([, v]) => v !== undefined && v !== '')) };
}

/** The session secret, or null when it is missing or too short (then /admin is not set up). */
export function ownerSecret(env: Env = ownerEnv()): string | null {
  return ownerSecretFrom(env);
}

/** True only for an exact member of the platform owner group (same group the hosted sites accept). */
export function isPlatformOwner(groups: unknown, env: Env = ownerEnv()): boolean {
  const want = platformOwnerGroup({ PUBLISH_OWNER_GROUP: typeof env.PUBLISH_OWNER_GROUP === 'string' && env.PUBLISH_OWNER_GROUP ? env.PUBLISH_OWNER_GROUP : undefined });
  return Array.isArray(groups) && groups.some((g) => g === want);
}

/** For server components and routes: the signed-in owner, or null. */
export async function currentOwner(cookieHeader: string | null | undefined): Promise<OwnerSession | null> {
  return readOwnerSession(cookieHeader, ownerSecret());
}

/** A same-origin POST (both owner forms post to this host only). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  return !!origin && origin === new URL(req.url).origin;
}
