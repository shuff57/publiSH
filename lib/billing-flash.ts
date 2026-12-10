// What the billing route hands back to the board (app/api/publish/owner/billing): the Stripe link it
// made, or Stripe's reason for refusing. It travels in the address of the redirect, so anyone could write
// the same address into a link and send it to the owner: and the owner's session cookie is SameSite=Lax,
// so it would ride along. Without more, a stranger's own checkout.stripe.com page could appear on the
// board as "the setup invoice you just made" and be pasted into the note the owner sends to a client.
//
// So the route SIGNS what it hands back (HMAC, with the owner session secret and its own label), and the
// board shows it only if the signature checks out and it is fresh. Anything else shows nothing.
import { constantTimeEqual } from '@/lib/auth/hex';
import { isStripeLink } from '@/lib/billing-stripe';

/** How long a made link stays on the board: enough to copy it, not enough to keep. */
export const FLASH_SECONDS = 15 * 60;

export interface Flash {
  site: string;
  /** setup_invoice | subscribe_link | card_link, or '' for a refusal. */
  made: string;
  /** The Stripe address, or '' for a refusal. */
  url: string;
  /** Stripe's reason for refusing, or '' for a link. */
  why: string;
}

const b64u = (bytes: Uint8Array) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function mac(f: Flash, at: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  // Its own label, so nothing signed for the session cookie (or anything else) can pass as one of these. JSON, so no field can run into the next.
  const text = `publish-billing-flash.v1.${JSON.stringify([f.site, f.made, f.url, f.why, at])}`;
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))));
}

/** The query string the route redirects with (no leading "?"). */
export async function flashQuery(f: Flash, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const q = new URLSearchParams({ site: f.site, made: f.made, link: f.url, why: f.why, at: String(nowSec), sig: await mac(f, nowSec, secret) });
  return q.toString();
}

/**
 * What the board may show from its address: the flash, if it was signed by this site's own route, is less
 * than FLASH_SECONDS old, and (for a link) really is a Stripe page. Otherwise null.
 */
export async function readFlash(q: Record<string, string | string[] | undefined>, secret: string | null, nowSec = Math.floor(Date.now() / 1000)): Promise<Flash | null> {
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '');
  const sig = one('sig');
  const at = Number(one('at'));
  if (!secret || !sig || !Number.isInteger(at)) return null;
  if (at > nowSec + 60 || nowSec - at > FLASH_SECONDS) return null;
  const f: Flash = { site: one('site'), made: one('made'), url: one('link'), why: one('why').slice(0, 300) };
  if (!constantTimeEqual(sig, await mac(f, at, secret))) return null;
  if (f.url && !isStripeLink(f.url)) return null;
  return f;
}
