import { getD1 } from '@/lib/db';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { redeemSignIn, startSession } from '@/lib/market-cards';
import { hasOpenRequest, signedInMakers } from '@/lib/credits';
import { refuse, see } from '../_shared';
import { MARKET_SHOP, marketShopEnabled, shopMessageReturn, shopSignInPath } from '@/lib/market-shop-pilot';

// POST /api/publish/card/signin (form: token, from the link's #fragment): uses the link once and starts a short
// card session (__Host-, HttpOnly, Secure, SameSite=Lax). An unknown, used or expired link goes back to /makers/new.
// A link made for a hosted shop's owner (lib/market-cards.ts requestSignInLink) starts a board-only session and opens
// the makers' collab board; a card maker's opens their card. Either lands on /makers/credits instead while a "Made
// together" request is waiting for an answer from a maker this sign-in acts for (lib/credits.ts signedInScope: the
// card and the one shop the link was for).
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const ip = clientIp(req);
  if (ip && !(await checkRateLimit(db, 'cardSignin', ip)).allowed) return see(origin, '/makers/new?error=busy');
  const form = await req.formData().catch(() => null);
  const shop = form?.get('shop') === '1' && marketShopEnabled();
  const next = shop ? shopMessageReturn(form?.get('next')) : '';
  const who = await redeemSignIn(db, form?.get('token'));
  if (!who) return see(origin, shop ? shopSignInPath(next) + '&error=link' : '/makers/new?error=link');
  const cookie = await startSession(db, who.email, undefined, who.makerId);
  if (shop) return see(origin, next || MARKET_SHOP, cookie);
  // A "Made together" request waiting for a maker this sign-in acts for lands on it (the request email sent them here).
  const makers = await signedInMakers(db, who).catch(() => []);
  for (const m of makers) if (await hasOpenRequest(db, m.id).catch(() => false)) return see(origin, '/makers/credits', cookie);
  return see(origin, who.makerId === null ? '/makers/card' : '/makers/collab', cookie);
}
