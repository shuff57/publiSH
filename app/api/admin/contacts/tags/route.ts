import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, ok } from '@/lib/admin-api';
import { findOrCreateTag, listTags } from '@/lib/contact-tags';
import { tagWrite } from '@/lib/contact-tags-api';

export const dynamic = 'force-dynamic';

// GET /api/admin/contacts/tags: the site's tags with how many people have each (Admin → Contacts).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await listTags(getD1()));
}

// POST /api/admin/contacts/tags  body: { name }: a new tag (or the one with that name already), at most TAG_MAX.
export async function POST(req: Request) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  const r = await findOrCreateTag(getD1(), w.body.name);
  return r.ok ? ok({ id: r.id }) : fail(r.error, r.status);
}
