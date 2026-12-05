// Ask AI for product text (Admin → Pieces): the menu line and the description, from what the owner
// has typed so far. One credit (lib/ai/page-edit.ts PAGE_COST.section).
import { askJson, AiError, type AiEnv } from './client';

export interface ProductTextRequest {
  name: string;
  course?: string;
  material?: string;
  /** What is there now, or the owner's notes. */
  short?: string;
  story?: string;
  /** What to ask for, e.g. "warmer, mention it is dishwasher safe". */
  instruction?: string;
}

const cut = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '');

export async function writeProductText(req: ProductTextRequest, opts: { env?: AiEnv; fetchImpl?: typeof fetch; shop?: string } = {}) {
  const name = cut(req.name, 80);
  if (!name) throw new AiError('Give the piece a name first.');
  const answer = await askJson(
    [
      {
        role: 'system',
        content: [
          `You write product text for a small shop${opts.shop ? ` called ${opts.shop}` : ''}. Answer with one JSON object only:`,
          '{ "short": "one line for the menu, at most 110 characters", "story": "two to four plain sentences: how it is made, what makes it special, how to use it; at most 600 characters" }',
          'Use only facts you are given. Never invent materials, sizes, prices, awards or claims. Write plainly and warmly.',
        ].join('\n'),
      },
      { role: 'user', content: JSON.stringify({ name, course: cut(req.course, 60), material: cut(req.material, 200), now: { short: cut(req.short, 120), story: cut(req.story, 2000) }, request: cut(req.instruction, 300) }) },
    ],
    { ...opts, maxTokens: 800 }
  );
  const short = cut(answer.short, 120);
  const story = cut(answer.story, 2000);
  if (!short && !story) throw new AiError('The AI did not write anything. Try again.');
  return { short, story };
}
