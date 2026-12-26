import { fail, guardWrite, ok } from '@/lib/admin-api';
import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { fixGrammar, grammarField, GRAMMAR_LIMITS } from '@/lib/ai/grammar';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { aiGate, askWithCredits } from '@/lib/ai/run';

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;

  const raw = await readCapped(req, 16 * 1024);
  if (!raw.ok) return raw.why === 'too_big' ? fail('That description is too large.', 413) : fail('Could not read the request.');
  let body: { field?: unknown; text?: unknown } | null;
  try {
    body = JSON.parse(raw.text);
  } catch {
    return fail('Invalid JSON');
  }
  const { field, text } = body ?? {};
  if (!grammarField(field) || typeof text !== 'string' || !text.trim() || text.length > GRAMMAR_LIMITS[field]) {
    return fail('Enter a description within the field’s length limit.');
  }

  const db = getD1();
  const cost = PAGE_COST.section;
  const gate = await aiGate(db, cost);
  if (!gate.ok) return gate.res;
  const run = await askWithCredits(db, cost, gate.credits, () => fixGrammar(text, field));
  if (!run.ok) return run.res;
  return ok({ text: run.value, credits: run.credits });
}
