// "Suggest a caption" for "Post this" (lib/hashtag.ts). The AI drafts a short social caption from the piece, class or
// page's own words and the site's name. It only drafts: the words go into the caption box, the owner changes or clears
// them, and nothing goes to haSHtag until they press the one button. Same model, zero-data-retention route, on/off
// switch and credits as the other Ask AI helpers (lib/ai/client.ts). Text only: the photo is never sent.
import { askJson, AiError, type AiEnv } from './client';

/** One credit, as a search description. */
export const CAPTION_COST = 1;
/** Short enough for every network the button posts to (X's 280, less the link that is added after it). */
export const CAPTION_MAX = 200;

const one = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

/** The caption as the box takes it: one paragraph, no quotes around it, no links or tags, cut at a word within CAPTION_MAX. */
export function fitCaption(text: string, max = CAPTION_MAX): string {
  // No links, and no tags of any kind (in case haSHtag ever shows a caption as HTML).
  const t = one(one(text).replace(/https?:\/\/\S+/g, '').replace(/<[^>]*>?/g, '')).replace(/^["“]|["”]$/g, '').trim();
  if (t.length <= max) return t;
  const room = t.slice(0, max + 1);
  const space = room.lastIndexOf(' ');
  return (space > 0 ? room.slice(0, space) : t.slice(0, max)).replace(/[\s,;:–—-]+$/, '');
}

export interface CaptionRequest {
  siteName: string;
  kind: 'piece' | 'class' | 'page';
  title: string;
  words: string;
}

export async function writePostCaption(req: CaptionRequest, opts: { env?: AiEnv; fetchImpl?: typeof fetch } = {}): Promise<string> {
  if (!one(req.title) && !one(req.words)) throw new AiError('There are no words to write from yet.');
  const answer = await askJson(
    [
      {
        role: 'system',
        content: [
          'You write a short social media caption for a small business sharing one thing from its own website. Answer with one JSON object only:',
          `{ "caption": "one or two plain sentences, at most ${CAPTION_MAX} characters" }`,
          'Warm and plain, in the business’s own voice. Use only facts given here: never invent prices, dates, claims, awards or offers.',
          'No link (one is added after it), no hashtags, at most one emoji.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          business: one(req.siteName).slice(0, 120),
          sharing: req.kind === 'piece' ? 'something for sale' : req.kind === 'class' ? 'a class' : 'a page of the website',
          title: one(req.title).slice(0, 150),
          words: req.words.slice(0, 3000),
        }),
      },
    ],
    { ...opts, maxTokens: 200 }
  );
  const caption = fitCaption(typeof answer.caption === 'string' ? answer.caption : '');
  if (!caption) throw new AiError('The AI did not write anything. Try again.');
  return caption;
}
