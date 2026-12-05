// Client-safe (no server imports): text shown when an endpoint answers 429.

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
