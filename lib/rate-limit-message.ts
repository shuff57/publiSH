// Client-safe (no server imports): text shown when an endpoint answers 429.

/**
 * Pay's answer when a typed code arrives past the code check's own limit (app/api/checkout/session): the code isn't looked
 * at, and the checkout page takes it off the order and says this under the code box.
 */
export const CODE_TRIES_MESSAGE = 'Too many codes tried from here. Try again in an hour.';

/** User-facing text for a 429 from any rate-limited endpoint (shared school/office networks included). */
export function rateLimitedMessage(retryAfterHeader: string | null): string {
  const sec = Number(retryAfterHeader);
  const wait =
    Number.isFinite(sec) && sec > 0
      ? sec >= 3600
        ? `about ${Math.ceil(sec / 3600)} hour(s)`
        : `about ${Math.max(1, Math.ceil(sec / 60))} minute(s)`
      : 'a while';
  return `Too many requests from your network just now (this can happen on a shared school or office connection). Please wait ${wait} and try again, or contact us if it keeps happening.`;
}
