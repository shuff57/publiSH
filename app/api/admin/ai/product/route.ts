import { getD1 } from '@/lib/db';
import { guardWrite, ok, readJson } from '@/lib/admin-api';
import { aiGate, askWithCredits } from '@/lib/ai/run';
import { bodyTooBig } from '@/lib/body-size';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { writeProductText, type ProductTextRequest } from '@/lib/ai/product-text';
import { site } from '@/lib/site';

// Ask AI for a piece's menu line and description (Admin → Pieces): POST { name, course, material,
// short, story, instruction } → { short, story, credits }. One credit, only when used (lib/ai/run.ts).
const BODY_MAX = 64 * 1024;

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const big = bodyTooBig(req, BODY_MAX);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const db = getD1();
  const cost = PAGE_COST.section;
  const gate = await aiGate(db, cost);
  if (!gate.ok) return gate.res;
  const run = await askWithCredits(db, cost, gate.credits, () => writeProductText((json.body ?? {}) as ProductTextRequest, { shop: site().name }));
  if (!run.ok) return run.res;
  return ok({ ...run.value, credits: run.credits });
}
