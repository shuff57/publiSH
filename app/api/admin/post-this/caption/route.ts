import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { aiGate, askWithCredits } from '@/lib/ai/run';
import { bodyTooBig } from '@/lib/body-size';
import { CAPTION_COST, writePostCaption } from '@/lib/ai/post-caption';
import { isPostKind, postTarget, postThisKey } from '@/lib/post-this';
import { site } from '@/lib/site';

// "Suggest a caption" for "Post this" (lib/ai/post-caption.ts): POST { kind, ref } → { caption, credits }. Written from the
// thing's own public words; it only answers, and the owner edits the box. One credit, only when an answer comes back.
// Hidden like the button (lib/post-this.ts), so it is never a back door to Ask AI.
const BODY_MAX = 4 * 1024;

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!(await postThisKey())) return fail('Not found', 404);
  const big = bodyTooBig(req, BODY_MAX);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { kind?: unknown; ref?: unknown };
  if (!isPostKind(b.kind) || typeof b.ref !== 'string') return fail('Unknown kind');
  const db = getD1();
  const gate = await aiGate(db, CAPTION_COST);
  if (!gate.ok) return gate.res;
  const target = await postTarget(db, b.kind, b.ref);
  if (!target) return fail('Only something on the site now can be posted: publish or show it first.', 409);
  const kind = b.kind;
  const run = await askWithCredits(db, CAPTION_COST, gate.credits, () => writePostCaption({ siteName: site().name, kind, title: target.title, words: target.words }));
  if (!run.ok) return run.res;
  return ok({ caption: run.value, credits: run.credits });
}
