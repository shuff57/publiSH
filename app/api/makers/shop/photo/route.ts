import { getD1 } from '@/lib/db';
import { bodyTooBig } from '@/lib/body-size';
import { sniffImage } from '@/lib/etsy-import';
import { MARKET_SHOP, marketShopEnabled, shopListingValid, shopSignInPath, shopUuidValid } from '@/lib/market-shop-pilot';
import { addShopPhoto, ownedShopListing, removeShopPhoto } from '@/lib/market-shop-catalog';
import { sessionSignIn, sha256 } from '@/lib/market-cards';
import { marketBucket } from '@/lib/market-bucket';
import { keepPhoto } from '@/lib/photo-copy';
import { checkRateLimit } from '@/lib/rate-limit';
import { MAX_SIZE_BYTES } from '@/lib/r2';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const big = bodyTooBig(req, MAX_SIZE_BYTES + 64 * 1024);
  if (big) return big;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  if (!session) return see(origin, shopSignInPath());
  const form = await req.formData().catch(() => null);
  const id = form?.get('listing');
  if (!shopListingValid(id)) return new Response('Invalid listing', { status: 400 });
  const listing = await ownedShopListing(db, session.email, id);
  if (!listing) return new Response('Listing not found', { status: 404 });
  const back = (notice: string) => see(origin, `${MARKET_SHOP}/listing/${id}?notice=${notice}#photos`);
  const bucket = marketBucket();
  if (!bucket) return back('photo_error');

  const remove = form?.get('remove');
  if (shopUuidValid(remove)) {
    const photo = await removeShopPhoto(db, session.email, id, remove);
    if (photo) await bucket.delete(photo.object_key).catch(() => null);
    return back(photo ? 'photo_removed' : 'photo_error');
  }
  const file = form?.get('file');
  const alt = String(form?.get('alt') ?? '').trim();
  if (!(file instanceof File) || file.size > MAX_SIZE_BYTES || !alt || alt.length > 150) return back('photo_invalid');
  if (!(await checkRateLimit(db, 'cardPhoto', await sha256(`shop-photo:${session.email}`))).allowed) return back('photo_busy');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) return back('photo_invalid');
  const photoId = crypto.randomUUID();
  const key = await keepPhoto(bucket, `shops/${listing.shop_slug}/${id}/${photoId}`, bytes, type).catch(() => null);
  if (!key) return back('photo_error');
  const photo = await addShopPhoto(db, session.email, listing, photoId, key, alt);
  if (!photo) await bucket.delete(key).catch(() => null);
  return back(photo ? 'photo_added' : 'photo_full');
}
