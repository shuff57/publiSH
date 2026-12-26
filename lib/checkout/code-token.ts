// A short-lived pass for a discount code the code check (app/api/checkout/code) has already checked, so the checkout
// page's previews (its discount and its tax) can count the code without being a second, roomier way to try codes: they
// take only this pass, never a typed code. Trying codes stays on the code check's own limit (20 an hour).
//
// The pass is "<CODE>.<expires>.<mac>", the MAC keyed from AUTH_SECRET under its own label (lib/email-suppression.ts
// labelledKey): per site, can't be made without the secret, good for two to three hours (it ends on the hour). Without a usable AUTH_SECRET no
// pass is made, and the previews count no code (the route that charges still checks the code itself).
import { hmacHex, labelledKey } from '@/lib/email-suppression';
import { constantTimeEqual } from '@/lib/auth/hex';
import { normalizeCode } from './discount';

const LABEL = 'discount-code-pass:v1:';
export const CODE_PASS_TTL_SEC = 2 * 60 * 60;
/**
 * Passes end on the hour, so one made again for the same code within the hour is the same string: the code check runs
 * again on every cart change, and a pass that changed each time would make both previews run twice. Good for 2 to 3 hours.
 */
const WINDOW_SEC = 60 * 60;
const PASS = /^([A-Z0-9][A-Z0-9_-]{2,29})\.(\d{1,12})\.([0-9a-f]{32})$/;

/** A pass for a checked code, or null without a key. */
export async function codePass(code: string, now = Date.now(), secret?: string): Promise<string | null> {
  const key = await labelledKey(LABEL, secret);
  if (!key) return null;
  const expires = Math.ceil((Math.floor(now / 1000) + CODE_PASS_TTL_SEC) / WINDOW_SEC) * WINDOW_SEC;
  const payload = `${code}.${expires}`;
  return `${payload}.${(await hmacHex(key, payload)).slice(0, 32)}`;
}

/**
 * Whether a pass vouches for this typed code: valid, not run out, and for the same code. Such a pass was only made by the
 * code check, under its limit, for a code that worked, so checking that code again costs no try (a buyer changing the
 * cart or the note never runs out). Anything else is a guess and counts.
 */
export async function passCovers(pass: unknown, raw: unknown): Promise<boolean> {
  const code = normalizeCode(raw);
  return code !== null && (await codeFromPass(pass)) === code;
}

/** The code a pass is for, or null: unknown shape, expired, not this site's, or no key. */
export async function codeFromPass(pass: unknown, now = Date.now(), secret?: string): Promise<string | null> {
  if (typeof pass !== 'string') return null;
  const m = PASS.exec(pass);
  if (!m || Number(m[2]) * 1000 <= now) return null;
  const key = await labelledKey(LABEL, secret);
  if (!key) return null;
  const want = (await hmacHex(key, `${m[1]}.${m[2]}`)).slice(0, 32);
  return constantTimeEqual(m[3], want) ? m[1] : null;
}
