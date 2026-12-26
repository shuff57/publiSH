import { fail, guardWrite, ok } from '@/lib/admin-api';
import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { updateSearchDescription } from '@/lib/builder/store';
import { validatePageShare } from '@/lib/page-settings';
import { getPageInfo } from '@/lib/site-pages';

export async function PATCH(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const raw = await readCapped(req, 8 * 1024);
  if (!raw.ok) return fail('Could not read the search description.', raw.why === 'too_big' ? 413 : 400);
  let body: { before?: unknown; description?: unknown } | null;
  try {
    body = JSON.parse(raw.text);
  } catch {
    return fail('Invalid JSON');
  }
  if (typeof body?.before !== 'string' || typeof body.description !== 'string' || !body.description.trim()) {
    return fail('Enter a search description.');
  }
  const clean = validatePageShare({ description: body.description });
  if (!clean.ok) return fail(clean.error);

  const db = getD1();
  const info = await getPageInfo(db, (await params).key);
  if (!info?.shareable) return fail('No such page', 404);
  const { description } = clean.value;
  if (!(await updateSearchDescription(db, info.key, body.before, description, info.custom))) {
    return fail('The search description changed. Refresh the page and review it again.', 409);
  }
  return ok({ description });
}
