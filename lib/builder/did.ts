import { stripShared } from './shared';
import type { PageDoc, Section } from './types';

/** What an owner has done to the page since visitors last saw it, in the words of the first steps (lib/make-it-yours.ts). */
export type DidStep = 'look' | 'photos' | 'words' | 'add';

const PICTURE = /^\/(?:api\/images|placeholders|templates)\/\S+$|^(?:\/|https:\/\/)\S+\.(?:jpe?g|png|webp|gif|avif|svg)(?:\?\S*)?$/i;
/** Settings, not words: which layout, which color, where a button leads. */
const WORDS = /[a-z]\S*\s+\S|^[A-Z0-9“"'$]/;

/** Every written thing in a section, by the kind of place it is at: items of a list share one place, so taking the first
 *  one away does not look like changing all the others. */
function read(s: Section): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (value: unknown, at: string): void => {
    if (typeof value === 'string') out.set(at, [...(out.get(at) ?? []), value]);
    else if (Array.isArray(value)) value.forEach((v) => walk(v, `${at}[]`));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${at}.${k}`);
  };
  walk(s.content, '');
  return out;
}
/** Goes with a photo: its description, and the point kept in view. Changing one is not "changing the words". */
const OF_A_PHOTO = /(?:alt|focus)$/i;

export function stepsDid(doc: PageDoc, live: PageDoc | null): DidStep[] {
  const did = new Set<DidStep>();
  if (doc.look) did.add('look');
  if (live) {
    const before = new Map(stripShared(live).sections.map((s) => [s.id, s]));
    for (const s of stripShared(doc).sections) {
      const old = before.get(s.id);
      if (!old) { did.add('add'); continue; }
      const now = read(s), was = read(old);
      for (const [at, values] of now) {
        const before = was.get(at) ?? [];
        for (const v of values) {
          if (before.includes(v)) continue;
          if (PICTURE.test(v)) did.add('photos');
          // One small word ("candles"), or nothing at all, counts too where there is one such place and it held words.
          else if (!OF_A_PHOTO.test(at) && (WORDS.test(v) || (!at.includes('[]') && WORDS.test(before[0] ?? '')))) did.add('words');
        }
      }
    }
  }
  return (['look', 'photos', 'words', 'add'] as const).filter((x) => did.has(x));
}
