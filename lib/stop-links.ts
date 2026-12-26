// Signed "stop" links for service emails that have no order behind them (lib/review-optout.ts: the Google review asks;
// lib/form-autoreply.ts: the contact form auto-reply). A link carries a token: the address's keyed fingerprint (64 hex)
// followed by a 128-bit MAC of it under a second key. It needs no table, puts no address in the URL, can't be forged
// without AUTH_SECRET, can't be carried to another site, and never expires. Each use has its own pair of labels, so
// one list's fingerprints and tokens are unrelated to another's.
// Relative imports only: the daily cron makes these links.
import { hmacHex, keyedFingerprint, labelledKey } from './email-suppression';
import { constantTimeEqual } from './auth/hex';

/** The MAC's length in hex (128 bits). */
const SIG_HEX = 32;
/** A signed stop token: a 64-hex fingerprint and a 32-hex MAC. */
export const STOP_TOKEN = /^[0-9a-f]{96}$/;

export interface StopKeys {
  /** Fingerprints in the opt-out list. */
  opt: string;
  /** Signs the stop links. */
  stop: string;
}

/** Both keys for a pair of labels, or null without a usable AUTH_SECRET. */
export async function stopKeys(optLabel: string, stopLabel: string, secret?: string, siteKey?: string): Promise<StopKeys | null> {
  const [opt, stop] = await Promise.all([labelledKey(optLabel, secret, siteKey), labelledKey(stopLabel, secret, siteKey)]);
  return opt && stop ? { opt, stop } : null;
}

/** The token for an address (already in the form the list keys it by). */
export async function signedToken(keys: StopKeys, address: string): Promise<string> {
  const fp = await keyedFingerprint(keys.opt, address);
  return fp + (await hmacHex(keys.stop, fp)).slice(0, SIG_HEX);
}

/** The fingerprint a token carries, or null when it isn't one these keys made. */
export async function tokenFingerprint(keys: StopKeys, token: string): Promise<string | null> {
  if (!STOP_TOKEN.test(token)) return null;
  const fp = token.slice(0, 64);
  return constantTimeEqual((await hmacHex(keys.stop, fp)).slice(0, SIG_HEX), token.slice(64)) ? fp : null;
}
