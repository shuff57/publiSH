import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { AiError } from '@/lib/ai/client';
import { editPage } from '@/lib/ai/page-edit';
import { validateDoc } from '@/lib/builder/validate';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';
import { checkLook } from '@/lib/site-theme';
import { SECTION_DEFS } from '@/components/site-sections/defs';

// Ask AI in publiSH's public editor sandbox (showcase Worker only): POST { doc, instruction, sectionId? }.
// No credits; instead 3 requests a day per visitor's network address and 300 a day in all
// (lib/rate-limit.ts sandboxAi, sandboxAiAll). Photos may only be the templates' own.
const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

export async function POST(req: Request) {
  if (!site().showcase) return json({ success: false, error: 'Not found' }, 404);
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(req.url).host) return json({ success: false, error: 'Not allowed' }, 403);
  let body: { doc?: unknown; instruction?: unknown; sectionId?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ success: false, error: 'Send the page as JSON.' }, 400);
  }
  const v = validateDoc(body.doc, SECTION_DEFS, { strict: false, isImageUrl: (u) => /^\/templates\/[\w./-]+$/.test(u), kind: 'page', look: checkLook });
  if (!v.ok) return json({ success: false, error: v.error }, 400);
  const ip = clientIp(req);
  if (!ip) return json({ success: false, error: 'Ask AI could not tell who is asking. Try again.' }, 400);
  const db = getD1();
  const mine = await checkRateLimit(db, 'sandboxAi', ip);
  if (!mine.allowed) return json({ success: false, limit: true, error: 'That was your 3 AI edits for today on the sample. On your own site, every plan comes with hundreds a month.' }, 429);
  const all = await checkRateLimit(db, 'sandboxAiAll', 'all');
  if (!all.allowed) return json({ success: false, limit: true, error: 'The sample has used all its AI edits for today. Try again tomorrow, or start your own site.' }, 429);
  try {
    const sectionId = typeof body.sectionId === 'string' && body.sectionId ? body.sectionId : undefined;
    const out = await editPage({ doc: v.value, instruction: String(body.instruction ?? ''), sectionId, kind: 'page' }, SECTION_DEFS);
    return json({ success: true, data: out });
  } catch (e) {
    return json({ success: false, error: e instanceof AiError ? e.message : 'Ask AI failed. Try again.' }, e instanceof AiError ? 422 : 500);
  }
}
