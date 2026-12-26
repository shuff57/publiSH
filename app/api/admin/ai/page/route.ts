import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { aiGate, askWithCredits } from '@/lib/ai/run';
import { bodyTooBig } from '@/lib/body-size';
import { editPage, PAGE_COST } from '@/lib/ai/page-edit';
import { validateDoc } from '@/lib/builder/validate';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { checkLook } from '@/lib/site-theme';
import { isBusinessKind } from '@/lib/privacy-kinds';
import { SECTION_DEFS } from '@/components/site-sections/defs';

// Ask AI in the page editor (admin): POST { doc, instruction, sectionId?, kind? } → { doc, summary,
// credits }. Costs PAGE_COST credits from this month's allowance (lib/ai/credits.ts), only when the
// AI's answer is used (lib/ai/run.ts). The page is not saved here: the editor puts the answer in the draft.
/** A page as JSON is at most MAX_DOC_BYTES characters (lib/builder/validate.ts); this leaves room for any letters. */
const BODY_MAX = 1024 * 1024;

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const big = bodyTooBig(req, BODY_MAX);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { doc?: unknown; instruction?: unknown; sectionId?: unknown; kind?: unknown };
  const kind = typeof b.kind === 'string' ? b.kind : 'page';
  const v = validateDoc(b.doc, SECTION_DEFS, { strict: false, isImageUrl: (u) => IMAGE_URL.test(u), kind, look: checkLook, policy: isBusinessKind });
  if (!v.ok) return fail(v.error);
  const sectionId = typeof b.sectionId === 'string' && b.sectionId ? b.sectionId : undefined;
  const cost = sectionId ? PAGE_COST.section : PAGE_COST.page;
  const db = getD1();
  const gate = await aiGate(db, cost);
  if (!gate.ok) return gate.res;
  const run = await askWithCredits(db, cost, gate.credits, () => editPage({ doc: v.value, instruction: String(b.instruction ?? ''), sectionId, kind }, SECTION_DEFS));
  if (!run.ok) return run.res;
  return ok({ ...run.value, cost, credits: run.credits });
}
