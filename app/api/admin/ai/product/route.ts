import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { AiError } from '@/lib/ai/client';
import { getCredits, spendCredits } from '@/lib/ai/credits';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { writeProductText, type ProductTextRequest } from '@/lib/ai/product-text';
import { site } from '@/lib/site';

// Ask AI for a piece's menu line and description (Admin → Pieces): POST { name, course, material,
// short, story, instruction } → { short, story, credits }. One credit, only when used.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const db = getD1();
  const credits = await getCredits(db);
  const cost = PAGE_COST.section;
  if (credits.limit === 0) return fail('Ask AI is not switched on for this site.', 403);
  if (credits.left < cost) return fail(`Not enough AI credits left this month (${credits.left} of ${credits.limit}). They refill on the 1st.`, 402);
  try {
    const out = await writeProductText((json.body ?? {}) as ProductTextRequest, { shop: site().name });
    await spendCredits(db, cost);
    return ok({ ...out, credits: { ...credits, used: credits.used + cost, left: credits.left - cost } });
  } catch (e) {
    return fail(e instanceof AiError ? e.message : 'Ask AI failed. Try again.', e instanceof AiError ? 422 : 500);
  }
}
