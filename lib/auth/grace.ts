// The grace switch for the old sign-ins. LeftHandDev is the only sign-in (lib/auth/lefthanddev.ts);
// email + password, Google and the password reset keep working for a while so nobody is locked out
// while their LeftHandDev account is set up. Set `PASSWORD_LOGIN=off` on a Worker (a variable, no
// deploy of new code: `wrangler secret put PASSWORD_LOGIN --env <env>`) to end them. Any other value,
// or none, leaves them on. Read on every request, never cached at start-up, so flipping it needs no
// rebuild. LeftHandDev sign-in does not look at it.
//
// Everything the switch governs asks passwordLoginAllowed(): the "unified-credentials" and Google
// sign-ins (lib/auth/config.ts), the password check for a site owner's one-time pass
// (adminByPassword, lib/auth/handoff.ts), register, password reset, the admin password change and
// publiSH's own password step (app/api/publish/login). When the 30 days are over, delete them all.
import { getCloudflareContext } from '@opennextjs/cloudflare';

/** What a refused password route says. */
export const PASSWORD_LOGIN_ENDED = 'Sign in with LeftHandDev. Passwords on this site have ended.';

type Env = Record<string, string | undefined>;

/** The Worker's own environment, falling back to process.env (local dev and tests). */
export function runtimeEnv(name: string): string | undefined {
  let cf: Env = {};
  try {
    cf = getCloudflareContext().env as unknown as Env;
  } catch {}
  return cf?.[name] ?? process.env[name];
}

/** False only when PASSWORD_LOGIN is "off" (any letter case). */
export function passwordLoginAllowed(env?: Env): boolean {
  const v = env ? env.PASSWORD_LOGIN : runtimeEnv('PASSWORD_LOGIN');
  return (v ?? '').trim().toLowerCase() !== 'off';
}
