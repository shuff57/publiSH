// The result of a try-it test (lib/try-tests.ts), in one plain sentence. Nothing here switches anything: the owner
// reads it and decides.
//
// What is compared: for each version, the page loads that showed it, and how many of those had a click on a link or a
// button (a page load counts once, however many times the visitor clicks; lib/try-tests.ts recordTryClick). So each
// page load is one yes/no trial and the two click rates are two proportions.
//
// THE METHOD (why checking every day is safe): a mixture sequential probability ratio test (mSPRT; Johari, Pekelis and
// Walsh, "Always valid inference", 2017). Its statistic Λ is a likelihood ratio averaged over a normal prior on the gap
// between the two click rates (sd TAU), computed on the normal approximation with the pooled variance. Under "no real
// gap", Λ is a martingale with mean 1, so by Ville's inequality the chance it EVER reaches 1/ALPHA is at most ALPHA.
//
// That guarantee is about the RUNNING MAXIMUM of Λ, not about today's Λ: a gap that crossed the line once may shrink
// again, and a sentence that named a winner and then took it back would be checked on every look, which is exactly
// what the guarantee does not cover. So the result is read from the whole history (verdictOver): Λ is worked out on
// the running totals at the end of each day (one row per day in try_test_days), from the first day both versions
// have MIN_VIEWS_EACH page loads (and a handful of clicks and non-clicks), and the largest one is kept. Once Λ has
// reached 1/ALPHA on some day, the winner is fixed, in the direction it had that day, and stays on screen for the rest
// of the test and after it ends; "very" or "fairly" sure comes from the largest Λ, so it can only go up. The owner can
// open the results every day for months and still gets a false winner less than 1 time in 20; the price is that such
// a rare false winner, once named, stays named. Skipping looks before the minimums can only lower that chance, and it
// keeps the normal approximation out of tiny counts. __tests__/try-tests.test.ts simulates daily peeking on tests with
// no real gap (the share that ever names a winner) and with a real one (a named winner never goes back).
//
// Only days whose totals can no longer change count as looks (frozenThrough): today's row still gets page loads, and
// a click token works the day after (lib/try-tests.ts readClickToken), so while a test runs, the last two days are not
// looked at yet. A winner can therefore show up to two days after its day, and never disappears again.
//
// "About N more page views" is a guide, not a promise: the page loads at which this same test would name a winner 4
// times in 5 if B were really LIFT better than A (30% more clicks), at the click rate seen so far.

export const ALPHA = 0.05;
/** The sd of the prior on the gap between the click rates (5 percentage points): the gaps small sites can hope to see. */
export const TAU = 0.05;
/** No winner is named before each version has had this many page loads. */
export const MIN_VIEWS_EACH = 100;
/** ...and the page loads, together, had at least this many with a click and this many without. */
export const MIN_OUTCOMES = 10;
/** The relative lift "about N more" is worked out for, and how often the test should find it. */
export const LIFT = 0.3;
export const POWER = 0.8;
/** The click rate assumed for the first 50 page loads, before there are enough to see the real one. A page load with a
 *  click on any link or button (the menu included) is common; a guess too high would promise too few page views, so
 *  this sits low, and the rate actually seen takes over after 50. */
export const GUESS_RATE = 0.25;
const Z_POWER = 0.8416212335729143; // the 80th percentile of the standard normal

export interface Counts {
  views: number;
  clicks: number;
}

export type Verdict =
  | { kind: 'waiting'; more: number }
  | { kind: 'close' }
  | {
      kind: 'winner';
      winner: 'a' | 'b';
      sure: 'fairly' | 'very';
      /** Set when all the totals so far now favour the OTHER version: the named winner is from earlier looks. */
      lately?: 'a' | 'b';
    };

const rate = (c: Counts) => (c.views > 0 ? Math.min(c.clicks, c.views) / c.views : 0);

/** log Λ for a gap `gap` with variance `v`. */
function logLambda(gap: number, v: number): number {
  const t2 = TAU * TAU;
  return 0.5 * Math.log(v / (v + t2)) + (gap * gap * t2) / (2 * v * (v + t2));
}

/** The mSPRT statistic Λ for B against A (1 = no evidence either way). */
export function lambda(a: Counts, b: Counts): number {
  if (a.views <= 0 || b.views <= 0) return 1;
  const pooled = (Math.min(a.clicks, a.views) + Math.min(b.clicks, b.views)) / (a.views + b.views);
  const v = pooled * (1 - pooled) * (1 / a.views + 1 / b.views);
  if (!(v > 0)) return 1;
  return Math.exp(logLambda(rate(b) - rate(a), v));
}

/** Whether a winner may be named at all yet (see the method above). */
export function enoughToJudge(a: Counts, b: Counts): boolean {
  const clicks = Math.min(a.clicks, a.views) + Math.min(b.clicks, b.views);
  const views = a.views + b.views;
  return a.views >= MIN_VIEWS_EACH && b.views >= MIN_VIEWS_EACH && clicks >= MIN_OUTCOMES && views - clicks >= MIN_OUTCOMES;
}

/** The click rate "about N more" is worked out at: what has been seen, once there is enough of it. */
export function baselineRate(a: Counts, b: Counts): number {
  const views = a.views + b.views;
  if (views < 50) return GUESS_RATE;
  const p = (Math.min(a.clicks, a.views) + Math.min(b.clicks, b.views)) / views;
  return Math.min(0.9, Math.max(0.02, p));
}

/**
 * Page loads per version at which this test names B the winner 4 times in 5 when B's rate is really `p` × (1 + LIFT):
 * the smallest n where an observed gap POWER-likely to be reached (the true gap less Z_POWER standard errors) is enough.
 */
export function viewsNeededEach(p: number): number {
  const q = Math.min(0.99, p * (1 + LIFT));
  const gap = q - p;
  const pooled = (p + q) / 2;
  const reached = (n: number) => {
    const se = Math.sqrt((p * (1 - p) + q * (1 - q)) / n);
    const v = (2 * pooled * (1 - pooled)) / n;
    const seen = gap - Z_POWER * se;
    return seen > 0 && logLambda(seen, v) >= Math.log(1 / ALPHA);
  };
  let lo = MIN_VIEWS_EACH;
  if (reached(lo)) return lo;
  let hi = lo * 2;
  while (!reached(hi) && hi < 10_000_000) hi *= 2;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (reached(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Rounded up so it reads as the estimate it is: 10s under 100, 50s under 1,000, then 100s. */
export function roughly(n: number): number {
  const step = n < 100 ? 10 : n < 1000 ? 50 : 100;
  return Math.max(step, Math.ceil(n / step) * step);
}

/** Not (yet) a winner: about how many more page views, or too close to call. Worked out once, on the totals. */
function notYet(a: Counts, b: Counts): Verdict {
  const need = 2 * viewsNeededEach(baselineRate(a, b));
  const have = a.views + b.views;
  return have < need ? { kind: 'waiting', more: roughly(need - have) } : { kind: 'close' };
}

const sureOf = (l: number): 'fairly' | 'very' => (1 / l <= 0.01 ? 'very' : 'fairly');

/** The result from ONE look at these totals. The page uses verdictOver (every day's look); this is one day of it. */
export function verdict(a: Counts, b: Counts): Verdict {
  if (enoughToJudge(a, b)) {
    const l = lambda(a, b);
    if (l >= 1 / ALPHA) return { kind: 'winner', winner: rate(b) > rate(a) ? 'b' : 'a', sure: sureOf(l) };
  }
  return notYet(a, b);
}

/** One day of a test: the page loads and clicks that day, for each version. */
export interface DayCounts {
  day: string;
  a: Counts;
  b: Counts;
}

export const sumDays = (days: DayCounts[]): { a: Counts; b: Counts } => {
  const a = { views: 0, clicks: 0 };
  const b = { views: 0, clicks: 0 };
  for (const d of days) {
    a.views += d.a.views;
    a.clicks += d.a.clicks;
    b.views += d.b.views;
    b.clicks += d.b.clicks;
  }
  return { a, b };
};

/**
 * The result from a test's whole history (see THE METHOD above): Λ on the running totals at the end of each day up to
 * and including `frozenThrough` (every day when it is left out). The first day it reached 1/ALPHA fixes the winner;
 * how sure is the largest Λ from a day when that same winner was ahead, so a later day when the other version leads
 * can never make the named winner look surer. When all the totals so far favour the other version, `lately` says so.
 * Without a winning day: waiting or too close, from all the totals so far.
 */
export function verdictOver(days: DayCounts[], frozenThrough?: string): Verdict {
  const sorted = [...days].sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
  const a = { views: 0, clicks: 0 };
  const b = { views: 0, clicks: 0 };
  let winner: 'a' | 'b' | null = null;
  let most = 0;
  for (const d of sorted) {
    a.views += d.a.views;
    a.clicks += d.a.clicks;
    b.views += d.b.views;
    b.clicks += d.b.clicks;
    if (frozenThrough !== undefined && d.day > frozenThrough) continue;
    if (!enoughToJudge(a, b)) continue;
    const l = lambda(a, b);
    const ahead = rate(b) > rate(a) ? 'b' : 'a';
    if (!winner && l >= 1 / ALPHA) winner = ahead;
    // Only a look that agrees with the named winner can make it surer.
    if (winner && ahead === winner && l > most) most = l;
  }
  if (winner) {
    const other = winner === 'a' ? 'b' : 'a';
    const totals = { a, b };
    const lately = rate(totals[other]) > rate(totals[winner]) ? other : undefined;
    return lately ? { kind: 'winner', winner, sure: sureOf(most), lately } : { kind: 'winner', winner, sure: sureOf(most) };
  }
  return notYet(a, b);
}

/** The last day whose totals can't change any more: the day before yesterday while a test runs (yesterday's clicks
 *  still count), every day once it has ended (nothing is counted then). */
export function frozenThrough(running: boolean, now = new Date()): string | undefined {
  return running ? new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10) : undefined;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** The one plain sentence, a second line that says what it means, and (only when the totals now favour the other
 *  version) a line saying so. `ended`: the test is over, so it says how it ended. */
export function verdictWords(v: Verdict, ended = false): { headline: string; detail: string; lately?: string } {
  if (ended && v.kind !== 'winner') {
    return v.kind === 'waiting'
      ? { headline: 'Ended before there were enough visitors to tell.', detail: '' }
      : { headline: 'Too close to call when it ended.', detail: '' };
  }
  if (v.kind === 'waiting') {
    return {
      headline: `Not enough visitors yet — about ${fmt(v.more)} more page views needed.`,
      detail: 'That is normal for a small site, and it can take months. Leave it running; nothing changes on its own.',
    };
  }
  if (v.kind === 'close') {
    return {
      headline: 'Too close to call so far.',
      detail: 'A and B are getting about the same clicks. Keep whichever you like better, or leave it running.',
    };
  }
  const name = v.winner.toUpperCase();
  return {
    ...(v.lately ? { lately: `Lately ${v.lately.toUpperCase()} is doing better; the result above is from earlier.` } : {}),
    headline: `${name} is getting more clicks, and we are ${v.sure} sure.`,
    detail:
      v.sure === 'very'
        ? `If A and B were really the same, a gap this big would show up less than 1 time in 100. Keep ${name} if you like it.`
        : `If A and B were really the same, a gap this big would show up less than 1 time in 20. Keep ${name} if you like it.`,
  };
}

/** A click rate for the results table: "12%", or "–" before any page loads. */
export function percent(c: Counts): string {
  return c.views > 0 ? `${Math.round(rate(c) * 100)}%` : '–';
}
