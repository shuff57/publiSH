import { getD1 } from '@/lib/db';
import { getListing, saveListing } from '@/lib/private-listings';
import { validateListing } from '@/lib/catalog-validate';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

// POST /api/admin/custom: create a private listing; returns its id and secret token.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateListing(json.body);
  if (!v.ok) return fail(v.error);
  const db = getD1();
  const id = await saveListing(db, v.value);
  const listing = await getListing(db, id);
  return ok({ id, token: listing?.token });
}
