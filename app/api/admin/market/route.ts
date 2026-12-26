import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { askRefresh, getMarketListing, marketAiBlock, marketConnection, saveMarketListing, validateListing } from '@/lib/market-listing';
import { site } from '@/lib/site';

// Admin → Settings → Makers market (lib/market-listing.ts): whether this shop is listed on publiSH's makers
// directory, under which craft, and the owner's note on how the work is made. Listing turns Ask AI off on this site.
// Turning it off asks publiSH to read the card again at once (signed as an opt-out, so it skips the 10-minute gap).
// Ask AI stays off until publiSH has actually read the "not listed" answer (lib/market-listing.ts marketAiBlock), so
// if that ask is lost the shop still leaves the directory first, at the next daily read.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await getMarketListing(getD1()));
}

export async function PUT(req: Request) {
  if (site().showcase) return fail('Not here', 404);
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateListing(json.body);
  if (!v.ok) return fail(v.error);
  const connection = marketConnection();
  if (v.value.listed && !connection.key) {
    return fail('publiSH needs to connect this site before you can submit a listing.', 503);
  }
  const db = getD1();
  await saveMarketListing(db, v.value);
  const leaving = !v.value.listed && (await marketAiBlock(db)) === 'leaving';
  if (leaving) await askRefresh({ ...connection, why: 'optout' }).catch(() => null);
  return ok({ ...v.value, leaving });
}
