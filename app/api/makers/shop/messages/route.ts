import { getD1 } from '@/lib/db';
import { MARKET_SHOP, marketShopEnabled, shopListingValid, shopMessagePath, shopSignInPath, shopSlugValid, shopUuidValid } from '@/lib/market-shop-pilot';
import { replyToShopThread, startShopThread } from '@/lib/market-shop-messages';
import { sessionSignIn, sha256 } from '@/lib/market-cards';
import { checkRateLimit } from '@/lib/rate-limit';
import { refuse, see } from '@/app/api/publish/card/_shared';

export async function POST(req: Request) {
  if (!marketShopEnabled()) return new Response('Not found', { status: 404 });
  const denied = refuse(req);
  if (denied) return denied;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  const form = await req.formData().catch(() => null);
  const slug = form?.get('shop');
  const item = form?.get('item');
  const thread = form?.get('thread');
  const start = shopSlugValid(slug) && shopListingValid(item) ? shopMessagePath(slug, item) : '';
  const inbox = MARKET_SHOP + '/messages';
  const back = shopUuidValid(thread) ? inbox + '?thread=' + thread : start;
  if (!back) return new Response('Invalid message', { status: 400 });
  if (!session) return see(origin, shopSignInPath(back));
  const body = String(form?.get('body') ?? '').trim();
  if (!body || body.length > 2000) return see(origin, back + '&notice=invalid');
  if (!(await checkRateLimit(db, 'marketShopMessages', await sha256(`shop-messages:${session.email}`))).allowed) {
    return see(origin, back + '&notice=busy');
  }
  const id = shopUuidValid(thread) ? await replyToShopThread(db, session.email, thread, body)
    : shopSlugValid(slug) && shopListingValid(item) ? await startShopThread(db, session.email, slug, item, body) : null;
  return id ? see(origin, inbox + '?thread=' + id + '&notice=sent') : new Response('Conversation not found', { status: 404 });
}
