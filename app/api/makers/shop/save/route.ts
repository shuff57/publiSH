import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { MARKET_SHOP, marketShopEnabled } from '@/lib/market-shop-pilot';
import { saveMarketShop } from '@/lib/market-shop';
import { sessionSignIn } from '@/lib/market-cards';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!site().showcase || !marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  if (!session) return see(origin, '/makers/new?shop=1&error=signed_out');
  const form = await req.formData().catch(() => null);
  if (!form || !(await saveMarketShop(db, session.email, form))) return see(origin, MARKET_SHOP + '?notice=invalid');
  return see(origin, MARKET_SHOP + '?notice=saved');
}
