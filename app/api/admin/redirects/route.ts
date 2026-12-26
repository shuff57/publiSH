import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { addRedirect, missingTable, removeRedirect } from '@/lib/redirects';

const UPDATE_FIRST = 'Moved addresses need a site update first. Ask us to switch them on.';
import { readTarget } from '@/lib/redirect-targets';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';

// Moved addresses in Admin → Pages (lib/redirects.ts):
//   POST   { from, to }  add an old address (or replace where one goes): `from` is a path or a whole link,
//                        `to` one of the site's pages ("/", "/maker", an own page's address)
//   DELETE { from }      remove one; its visitors see "Page not found" again

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = json.body as { from?: unknown; to?: unknown } | null;
  if (typeof b?.from !== 'string') return fail('Type the old address.');
  const db = getD1();
  const t = await readTarget(db, b.to);
  if (!t.ok) return fail(t.error);
  if (!t.to) return fail('Pick the page to send visitors to.');
  try {
    const r = await addRedirect(db, b.from, t.to, isDropStore(site()));
    return r.ok ? ok({ from: r.from }) : fail(r.error);
  } catch (err) {
    if (missingTable(err)) return fail(UPDATE_FIRST, 409);
    throw err;
  }
}

export async function DELETE(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const from = (json.body as { from?: unknown } | null)?.from;
  if (typeof from !== 'string') return fail('Which address?');
  try {
    await removeRedirect(getD1(), from);
  } catch (err) {
    if (missingTable(err)) return fail(UPDATE_FIRST, 409);
    throw err;
  }
  return ok({ removed: true });
}
