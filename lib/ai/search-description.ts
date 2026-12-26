// "Suggest" for a page's search description (SEO gaps item 3, owner 2026-12-12; Page settings). The AI drafts
// one from the page's published words, the site's name, and the town and search phrases from Get started.
// It only drafts: the words go into the description box, and nothing is saved until the owner presses Save.
// Same model, zero-data-retention route, on/off switch and credits as the other Ask AI helpers (lib/ai/client.ts).
// Photo descriptions have no Suggest: the route has no image-capable model (text only), so nothing is sent.
import { WORDS_MAX } from '@/lib/builder/page-words';
import { DESCRIPTION_CUT } from '@/lib/search-preview';
import { askJson, AiError, type AiEnv } from './client';

export { pageWords, WORDS_MAX } from '@/lib/builder/page-words';

const one = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

/**
 * A description at most DESCRIPTION_CUT characters long, whole: cut at the last sentence end that fits, else the
 * last word, with no "…" (it is meant to be used as it is).
 */
export function fitDescription(text: string, max = DESCRIPTION_CUT): string {
  const t = one(text).replace(/^["“]|["”]$/g, '').trim();
  if (t.length <= max) return t;
  const room = t.slice(0, max + 1);
  const sentence = Math.max(room.lastIndexOf('. '), room.lastIndexOf('! '), room.lastIndexOf('? '));
  if (sentence >= max * 0.5) return room.slice(0, sentence + 1);
  const space = room.lastIndexOf(' ');
  return (space > 0 ? room.slice(0, space) : t.slice(0, max)).replace(/[\s,;:–—-]+$/, '');
}

export interface DescriptionRequest {
  siteName: string;
  /** The page's name ("" for Home). */
  pageTitle: string;
  words: string;
  area: string;
  phrases: string[];
  /** What the box holds now, if anything. */
  current?: string;
}

export async function writeSearchDescription(req: DescriptionRequest, opts: { env?: AiEnv; fetchImpl?: typeof fetch } = {}): Promise<string> {
  const words = req.words.slice(0, WORDS_MAX);
  if (!words.trim() && !req.pageTitle.trim()) throw new AiError('The page has no words yet. Publish it with some words first.');
  const answer = await askJson(
    [
      {
        role: 'system',
        content: [
          'You write the search description for one page of a small business website: the line search engines show under the page name. Answer with one JSON object only:',
          `{ "description": "one or two plain sentences, at most ${DESCRIPTION_CUT} characters" }`,
          'Say what the page offers, in the words a customer would search for. Use one search phrase or the town naturally if they fit; never stuff them in.',
          'Use only facts on the page or given here. Never invent prices, awards, claims or places. No quotation marks, no emoji, no hashtags.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          site: one(req.siteName).slice(0, 120),
          page: one(req.pageTitle).slice(0, 90),
          town: one(req.area).slice(0, 120),
          searchPhrases: req.phrases.map(one).filter(Boolean).slice(0, 10),
          now: one(req.current).slice(0, 300),
          pageWords: words,
        }),
      },
    ],
    { ...opts, maxTokens: 300 }
  );
  const description = fitDescription(typeof answer.description === 'string' ? answer.description : '');
  if (!description) throw new AiError('The AI did not write anything. Try again.');
  return description;
}
