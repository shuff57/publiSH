import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { AiError } from '@/lib/ai/client';
import { getCredits, spendCredits } from '@/lib/ai/credits';
import { editPage, PAGE_COST } from '@/lib/ai/page-edit';
import { validateDoc } from '@/lib/builder/validate';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { checkLook } from '@/lib/site-theme';
import { isBusinessKind } from '@/lib/privacy-kinds';
import { SECTION_DEFS } from '@/components/site-sections/defs';

// Ask AI in the page editor (admin): POST { doc, instruction, sectionId?, kind? } → { doc, summary,
// credits }. Costs PAGE_COST credits from this month's allowance (lib/ai/credits.ts), only when the
// AI's answer is used. The page is not saved here: the editor puts the answer in the draft.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { doc?: unknown; instruction?: unknown; sectionId?: unknown; kind?: unknown };
  const kind = typeof b.kind === 'string' ? b.kind : 'page';
  const v = validateDoc(b.doc, SECTION_DEFS, { strict: false, isImageUrl: (u) => IMAGE_URL.test(u), kind, look: checkLook, policy: isBusinessKind });
  if (!v.ok) return fail(v.error);
  const sectionId = typeof b.sectionId === 'string' && b.sectionId ? b.sectionId : undefined;
  const cost = sectionId ? PAGE_COST.section : PAGE_COST.page;
  const db = getD1();
  const credits = await getCredits(db);
  if (credits.limit === 0) return fail('Ask AI is not switched on for this site.', 403);
  if (credits.left < cost) return fail(`Not enough AI credits left this month (${credits.left} of ${credits.limit}). They refill on the 1st.`, 402);
  try {
    const out = await editPage({ doc: v.value, instruction: String(b.instruction ?? ''), sectionId, kind }, SECTION_DEFS);
    await spendCredits(db, cost);
    return ok({ ...out, cost, credits: { ...credits, used: credits.used + cost, left: credits.left - cost } });
  } catch (e) {
    return fail(e instanceof AiError ? e.message : 'Ask AI failed. Try again.', e instanceof AiError ? 422 : 500);
  }
}
