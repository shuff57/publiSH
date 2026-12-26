// One way for every Ask AI route in the admin (page, product, search description) to reach the AI:
// - aiGate, before any other work: Ask AI switched on, a key set, and enough credits left this month;
// - askWithCredits, around the AI call itself: an hourly limit per site (each site has its own database, so the
//   subject is just "site"), then the credits are taken in one statement before the AI is asked, so requests sent
//   at the same time can't spend more than the month holds, and given back when the answer can't be used.
// The hourly limit also covers answers that fail, which cost no credits: they still reach the provider.
// publiSH's public sandbox (app/api/sandbox/ai) has no credits; it has its own limits per visitor and per day.
import { fail } from '@/lib/admin-api';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import { AiError, aiReady } from './client';
import { aiOffMessage, getCredits, refundCredits, reserveCredits, type Credits } from './credits';

export const notEnoughMessage = (c: Pick<Credits, 'left' | 'limit'>) =>
  `Not enough AI credits left this month (${c.left} of ${c.limit}). They refill on the 1st.`;

type Refused = { ok: false; res: Response };

/** Is Ask AI on and set up here, with `cost` credits left? This month's credits, or the answer to send back. */
export async function aiGate(db: D1Database, cost: number): Promise<{ ok: true; credits: Credits } | Refused> {
  const credits = await getCredits(db);
  if (credits.limit === 0) return { ok: false, res: fail(aiOffMessage(credits), 403) };
  if (!aiReady()) return { ok: false, res: fail('Ask AI is not set up on this site yet.', 403) };
  if (credits.left < cost) return { ok: false, res: fail(notEnoughMessage(credits), 402) };
  return { ok: true, credits };
}

/**
 * Runs `ask` (the call to the AI) for `cost` credits. The credits are taken first and given back if `ask` throws:
 * an AiError reads as 422 with its words, anything else as 500. `credits` is what aiGate returned.
 */
export async function askWithCredits<T>(
  db: D1Database,
  cost: number,
  credits: Credits,
  ask: () => Promise<T>,
  now = new Date()
): Promise<{ ok: true; value: T; credits: Credits } | Refused> {
  const rate = await checkRateLimit(db, 'askAi', 'site', now.getTime());
  if (!rate.allowed) return { ok: false, res: tooManyRequests(rate.retryAfterSec) };
  let used: number | null;
  try {
    used = await reserveCredits(db, cost, credits.limit, now);
  } catch (err) {
    console.error('[ai] taking credits failed', err);
    return { ok: false, res: fail('Ask AI failed. Try again.', 500) };
  }
  if (used === null) return { ok: false, res: fail(notEnoughMessage(await getCredits(db, now)), 402) };
  try {
    const value = await ask();
    return { ok: true, value, credits: { ...credits, used, left: Math.max(0, credits.limit - used) } };
  } catch (e) {
    await refundCredits(db, cost, now).catch((err) => console.error('[ai] giving credits back failed', err));
    return { ok: false, res: fail(e instanceof AiError ? e.message : 'Ask AI failed. Try again.', e instanceof AiError ? 422 : 500) };
  }
}
