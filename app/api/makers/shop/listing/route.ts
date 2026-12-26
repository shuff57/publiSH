import { getD1 } from '@/lib/db';
import { MARKET_SHOP, marketShopEnabled, shopListingValid, shopSignInPath } from '@/lib/market-shop-pilot';
import { saveShopListing } from '@/lib/market-shop-catalog';
import { sessionSignIn } from '@/lib/market-cards';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  if (!session) return see(origin, shopSignInPath());
  const form = await req.formData().catch(() => null);
  const id = String(form?.get('listing') ?? '');
  if (!form || (id && !shopListingValid(id))) return new Response('Invalid listing', { status: 400 });
  const listing = await saveShopListing(db, session.email, id, form);
  return see(origin, listing
    ? `${MARKET_SHOP}/listing/${listing.id}?notice=saved`
    : `${MARKET_SHOP}/listing/${id || 'new'}?notice=invalid`);
}
