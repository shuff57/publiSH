import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { site } from '@/lib/site';
import { checkPassType, checkSettings, savePassSettings, savePassType } from '@/lib/class-passes';

export const dynamic = 'force-dynamic';

// POST /api/admin/class-passes  body: { settings: { enabled, dailyCapCents } } or { type: pass type fields }
// Admin → Classes → Passes (lib/class-passes.ts): the switch and daily limit, or a new kind of pass.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!site().classes) return fail('Classes are not switched on for this site.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body && typeof json.body === 'object' ? json.body : {}) as Record<string, unknown>;
  const db = getD1();
  if (body.settings !== undefined) {
    const s = checkSettings(body.settings);
    if (!s.ok) return fail(s.error);
    await savePassSettings(db, s.value);
    return ok({ saved: true });
  }
  const t = checkPassType(body.type);
  if (!t.ok) return fail(t.error);
  const r = await savePassType(db, null, t.value);
  return r.ok ? ok({ id: r.id }) : fail(r.error);
}
