import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// Preview passwords the owner can see again on the board and resend (decided 2026-12-08: previews and
// trials only). scripts/preview-owner.ts seals each new password with the board's public key (wrangler var
// PREVIEW_LOGIN_PUBLIC_KEY) into hosted_sites.preview_login; only a Worker holding the private key (secret
// PREVIEW_LOGIN_KEY) can open it, and the board does so only for the signed-in owner. A paying customer
// signs in with their own LeftHandDev login, so nothing is kept once a site becomes a customer.
// WebCrypto only, so the same code runs in the script (Node) and the Worker.
import type { Status } from './trials';

const ALG = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;

const toB64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** A new key pair, base64 (spki public, pkcs8 private). Made once per board; the private half is a secret. */
export async function makePreviewLoginKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt'])) as CryptoKeyPair;
  return {
    publicKey: toB64(await crypto.subtle.exportKey('spki', pair.publicKey)),
    privateKey: toB64((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer),
  };
}

export async function sealPassword(publicKey: string, password: string): Promise<string> {
  const key = await crypto.subtle.importKey('spki', fromB64(publicKey), ALG, false, ['encrypt']);
  return toB64(await crypto.subtle.encrypt(ALG, key, new TextEncoder().encode(password)));
}

/** The password, or null when it can't be opened (no key, a different key, or a damaged value). */
export async function openPassword(privateKey: string | undefined, sealed: string): Promise<string | null> {
  if (!privateKey || !sealed) return null;
  try {
    const key = await crypto.subtle.importKey('pkcs8', fromB64(privateKey), ALG, false, ['decrypt']);
    return new TextDecoder().decode(await crypto.subtle.decrypt(ALG, key, fromB64(sealed)));
  } catch {
    return null;
  }
}

/** Shown while the site is a preview or a trial (a paused trial can restart); never for a customer. */
export const showsPreviewLogin = (status: Status) => status === 'preview' || status === 'trial' || status === 'paused';

type Db = { prepare: (sql: string) => { bind: (...v: unknown[]) => { all: <T>() => Promise<{ results: T[] }>; run: () => Promise<unknown> } } };

/** Sealed passwords by site key. Before migration 0067 there are none. */
export async function readSealedLogins(db: Db): Promise<Map<string, string>> {
  try {
    const { results } = await db.prepare("SELECT site_key, preview_login FROM hosted_sites WHERE preview_login != ''").bind().all<{ site_key: string; preview_login: string }>();
    return new Map(results.map((r) => [resolveSiteKey(r.site_key), r.preview_login]));
  } catch {
    return new Map();
  }
}

/** Forgets a site's preview password (it became a customer, or was taken down). Quiet before migration 0067. */
export async function clearPreviewLogin(db: Db, key: string): Promise<void> {
  await siteStatement(db, "UPDATE hosted_sites SET preview_login = '' WHERE site_key = ?site", key).run().catch(() => undefined);
}

/** The SQL the script runs on the board's database (base64 and a checked site key, so nothing to escape). */
export function storePreviewLoginSql(key: string, sealed: string): string {
  if (!/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(key) || !/^[A-Za-z0-9+/=]+$/.test(sealed)) throw new Error('bad site key or sealed value');
  return `INSERT OR IGNORE INTO hosted_sites (site_key) VALUES ('${key}'); UPDATE hosted_sites SET preview_login = '${sealed}' WHERE site_key = '${key}';`;
}

/** Keeps a site's sealed password on the board (the board's own "New password"). */
export async function storePreviewLogin(db: Db, key: string, sealed: string): Promise<void> {
  storePreviewLoginSql(key, sealed); // the same checks on the key and the sealed value
  await siteStatement(db, 'INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?site)', key).run();
  await siteStatement(db, 'UPDATE hosted_sites SET preview_login = ? WHERE site_key = ?site', sealed, key).run();
}
