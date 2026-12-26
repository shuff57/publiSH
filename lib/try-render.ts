// The page side of try-it tests (lib/try-tests.ts): which version this page load shows, as the Worker picked it, and
// the signed token its click script sends. Read once per request (the page's metadata and body both ask).
import { cache } from 'react';
import { headers } from 'next/headers';
import { authSecret } from './email-suppression';
import { site } from './site';
import { PICK_HEADER, clickToken, dayOfUtc, getRunningTest, parsePick, tryKeyFrom, type TryTest, type TryVersion } from './try-tests';

/** This site's click-token key, or null when the Worker has no usable AUTH_SECRET (then clicks aren't counted). */
export const tryKey = () => tryKeyFrom(authSecret(), site().key);

export interface TryPick {
  test: TryTest;
  version: TryVersion;
  /** Null without a key: the page still shows its version, but sends no clicks. */
  token: string | null;
}

/**
 * The version this page load shows, or null (A, not counted): no running test on the page, or the Worker made no pick
 * for this request (a bot, a prefetch, a move between pages in the browser), or its pick is for a test that has ended.
 */
export const tryPickFor = cache(async function tryPickFor(db: D1Database, pageKey: string): Promise<TryPick | null> {
  let raw: string | null = null;
  try {
    raw = (await headers()).get(PICK_HEADER);
  } catch {
    return null;
  }
  const pick = parsePick(raw);
  if (!pick) return null;
  const test = await getRunningTest(db, pageKey);
  if (!test || test.id !== pick.testId) return null;
  const key = await tryKey();
  return { test, version: pick.version, token: key ? await clickToken(key, test.id, pick.version, dayOfUtc(new Date())) : null };
});
