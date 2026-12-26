// How many search phrases a site's owner can type in Get started (SEO gaps item 1): PHRASES_MAX for everyone, and
// PHRASES_MAX_SEO while the board has the SEO tracking add-on on for this site (its signed flags, lib/marketing-todo.ts
// ownFlags) and the add-on is for sale (lib/hosting-plans.ts ADD_ON_READY). Until it is for sale, publiSH isn't asked.
import { ADD_ON_READY } from './hosting-plans';
import { ownFlags } from './marketing-todo';
import { PHRASES_MAX, PHRASES_MAX_SEO } from './site-profile';

export async function phraseBoxes(flags: () => Promise<{ addons: readonly string[] }> = ownFlags): Promise<number> {
  if (!ADD_ON_READY.seo) return PHRASES_MAX;
  try {
    return (await flags()).addons.includes('seo') ? PHRASES_MAX_SEO : PHRASES_MAX;
  } catch {
    return PHRASES_MAX;
  }
}

/**
 * The phrases to save from Get started: the ones typed in its `boxes` boxes, then any saved beyond them (typed while the
 * add-on was on, or while publiSH said so) kept as they were, so a month without the add-on, or publiSH not answering,
 * never deletes them. Repeats (any case) are dropped; never more than PHRASES_MAX_SEO.
 */
export function keepPhrases(typed: readonly string[], saved: readonly string[], boxes: number): string[] {
  const out = typed.slice(0, boxes);
  for (const p of saved.slice(boxes)) {
    if (out.length >= PHRASES_MAX_SEO) break;
    if (!out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out;
}

/**
 * The phrases the owner can see in Get started now: the first `phraseBoxes()`. Checks and Ask AI use only these; any
 * kept beyond them (from a month with the add-on) stay stored but aren't used until the boxes show them again.
 */
export async function shownPhrases(phrases: readonly string[], boxes: () => Promise<number> = phraseBoxes): Promise<string[]> {
  return phrases.slice(0, await boxes());
}

/** Whether this site has SEO tracking now: the add-on is for sale and the board has it on (its signed flags). */
export async function seoTrackingOn(flags: () => Promise<{ addons: readonly string[] }> = ownFlags): Promise<boolean> {
  if (!ADD_ON_READY.seo) return false;
  try {
    return (await flags()).addons.includes('seo');
  } catch {
    return false;
  }
}
