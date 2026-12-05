import { getD1 } from '@/lib/db';
import { HIDE_REASONS, setHidden, setReply } from '@/lib/guest-book';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/reviews/[id]: { reply?: string } and/or { hidden: boolean, reason?: one of HIDE_REASONS }.
// Hiding needs one of the content-rule reasons (the stars always still count); there is no other way
// to take a review down, so a low rating can't be removed for being low.
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Invalid id');
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { reply?: unknown; hidden?: unknown; reason?: unknown };
  const db = getD1();
  const exists = await db.prepare('SELECT id FROM guest_book WHERE id = ?').bind(id).first();
  if (!exists) return fail('Not found', 404);
  if (b.reply !== undefined) {
    if (typeof b.reply !== 'string' || b.reply.trim().length > 1000) return fail('A reply can be at most 1,000 characters.');
    await setReply(db, id, b.reply.trim());
  }
  if (b.hidden !== undefined) {
    if (typeof b.hidden !== 'boolean') return fail('hidden must be true or false.');
    if (b.hidden && !(HIDE_REASONS as readonly string[]).includes(String(b.reason))) {
      return fail('Pick the review rule it breaks. Reviews can only be hidden for breaking a rule, never for a low rating.');
    }
    await setHidden(db, id, b.hidden, b.hidden ? String(b.reason) : null);
  }
  return ok({ id });
}
