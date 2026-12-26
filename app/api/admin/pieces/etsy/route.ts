import { getD1 } from '@/lib/db';
import { BATCH_MAX, importBatch } from '@/lib/etsy-hosted';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { bodyTooBig } from '@/lib/body-size';

// POST /api/admin/pieces/etsy: { listings } (at most BATCH_MAX, read from Etsy's listings download in the browser by
// lib/etsy-import.ts) become hidden draft pieces. Every field is checked again here. Answers one outcome per listing:
// created, already here, or skipped with why. Photos come next, one piece at a time (./photos).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const big = bodyTooBig(req, 256 * 1024);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const listings = (json.body as { listings?: unknown })?.listings;
  if (!Array.isArray(listings) || !listings.length) return fail('Send the listings to import.');
  if (listings.length > BATCH_MAX) return fail(`At most ${BATCH_MAX} listings at a time.`);
  return ok({ outcomes: await importBatch(getD1(), listings) });
}
