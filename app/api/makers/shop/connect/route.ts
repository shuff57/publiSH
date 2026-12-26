import { getD1 } from '@/lib/db';
import { sessionSignIn } from '@/lib/market-cards';
import { ownedMarketShop } from '@/lib/market-shop';
import { createShopOnboarding, marketShopConnectKey } from '@/lib/market-shop-connect';
import { shopCheckoutConfig } from '@/lib/market-shop-checkout';
import { MARKET_SHOP, shopSignInPath } from '@/lib/market-shop-pilot';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  const key = marketShopConnectKey();
  if (!key) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  if (!session) return see(origin, shopSignInPath());
  const shop = await ownedMarketShop(db, session.email);
  if (!shop) return see(origin, MARKET_SHOP);
  if (shopCheckoutConfig(shop)) return see(origin, MARKET_SHOP);
  try {
    const url = await createShopOnboarding(db, shop, session.email, origin, key);
    return new Response(null, { status: 303, headers: { location: url, 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('[market-shop] Stripe onboarding could not start', error instanceof Error ? error.message : 'error');
    return see(origin, MARKET_SHOP + '?stripe=error');
  }
}
