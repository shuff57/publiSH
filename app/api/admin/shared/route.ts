import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanSharedName, newSharedId, SHARED_MAX, validateBody } from '@/lib/builder/shared';
import { countShared, createShared, listShared, noTable } from '@/lib/shared-sections';
import { SECTION_DEFS } from '@/components/site-sections/defs';

export const dynamic = 'force-dynamic';

const UPDATE_FIRST = 'Shared sections need a site update first. Ask us to switch them on.';

// GET /api/admin/shared: every shared section with where it is used (lib/shared-sections.ts).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await listShared(getD1()));
}

// POST /api/admin/shared  body: { name, type, body }: "Share this section". What it shows is checked as for
// Publish, since any published page that adds it shows it at once.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body && typeof json.body === 'object' ? json.body : {}) as Record<string, unknown>;
  const name = cleanSharedName(b.name);
  if (!name) return fail('Give it a name, such as “Book a lesson”.');
  const type = typeof b.type === 'string' ? b.type : '';
  const v = validateBody(type, b.body, SECTION_DEFS, { strict: true, isImageUrl: (u) => IMAGE_URL.test(u) });
  if (!v.ok) return fail(v.error);
  const db = getD1();
  try {
    if ((await countShared(db)) >= SHARED_MAX) return fail(`A site can have up to ${SHARED_MAX} shared sections.`);
    const id = newSharedId();
    await createShared(db, { id, name, type, body: v.value });
    return ok({ id, name, type, body: v.value, hasDraft: false, usage: { live: [], draft: [] } });
  } catch (err) {
    if (noTable(err)) return fail(UPDATE_FIRST, 409);
    throw err;
  }
}
