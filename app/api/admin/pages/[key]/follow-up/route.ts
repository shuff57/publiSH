import { fail, guardWrite, ok } from '@/lib/admin-api';
import { followUpChanges, saveFollowUp } from '@/lib/ai/follow-up';
import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { getPageInfo } from '@/lib/site-pages';

export async function PATCH(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;

  const raw = await readCapped(req, 96 * 1024);
  if (!raw.ok) return fail('Could not read the follow-up answers.', raw.why === 'too_big' ? 413 : 400);
  let body: unknown;
  try {
    body = JSON.parse(raw.text);
  } catch {
    return fail('Invalid JSON');
  }
  const changes = followUpChanges(body);
  if (!changes) return fail('Invalid follow-up answers.');

  const db = getD1();
  const page = await getPageInfo(db, (await ctx.params).key);
  if (!page) return fail('No such page', 404);
  await saveFollowUp(db, page.key, changes);
  return ok({ saved: true });
}
