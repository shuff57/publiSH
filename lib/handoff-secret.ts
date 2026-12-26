// Each hosted site's own handoff secret (lib/auth/handoff.ts): publiSH keeps one master (its PUBLISH_HANDOFF_SECRET)
// and sends each site hex(HMAC-SHA256(master, site key)); the site keeps only its own value, in its own
// PUBLISH_HANDOFF_SECRET, and compares what it's sent with that (it never knows the master or another site's value).
// So a site whose settings leak can be handed people only for itself, never for 4U3D or any other site (#92 review).
// scripts/handoff-secret.mjs prints a site's value for `wrangler secret put`. Web Crypto only, and the plain-data site
// list (stableSiteKey: a renamed site keeps the value its Worker already holds).
//
// Rotating the master (only if it may have leaked): a new PUBLISH_HANDOFF_SECRET on publiSH, then every site's handoff
// value derived again (this file) AND every site's PREVIEW_PASSWORD_KEY (lib/preview-password.ts sitePasswordKey, from
// the same master), in one sitting: until each site has its new values, publiSH can't hand off to it or reset its
// preview password.

/** The master is real only at 32 characters or more; anything shorter is a mistake, not a secret. */
import { stableSiteKey } from './sites';

export const usableMaster = (master: unknown): master is string => typeof master === 'string' && master.length >= 32;

/**
 * This site's value: 64 hex characters, from the master and the site key. When PUBLISH_LOGIN_SITES points the key at
 * another address (a test copy), the value is for that address too (`<key>@<origin>`), so a test copy is never sent
 * the live site's value (#92 review).
 */
export async function siteHandoffSecret(master: string, siteKey: string, overrideOrigin?: string): Promise<string> {
  const key = stableSiteKey(siteKey);
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(master), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(overrideOrigin ? `${key}@${overrideOrigin}` : key)));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}
