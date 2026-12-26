import { getD1 } from '@/lib/db';
import { normEmail, requestSignInLink } from '@/lib/market-cards';
import { sendCardSignInLink } from '@/lib/email/send';
import { refuse, see } from '../_shared';
import { marketShopEnabled, shopMessageReturn, shopSignInPath } from '@/lib/market-shop-pilot';

// POST /api/publish/card/link (form: email, and `for` from a "Made together" request email: the hosted shop it was
// about): emails a one-time sign-in link for the free card. Every address gets the same email and the same answer
// ("check your email"), whether or not it has a card or owns that shop, so nobody can learn who does. Limited per IP
// and per address. The link is built from the configured site address, never from this request.
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const origin = new URL(req.url).origin;
  const form = await req.formData().catch(() => null);
  const shop = form?.get('shop') === '1' && marketShopEnabled();
  const returnTo = shop ? shopMessageReturn(form?.get('next')) : '';
  const next = (query: string) => shop ? shopSignInPath(returnTo) + '&' + query : `/makers/new?${query}`;
  // A field people never see: a form that fills it in is a bot. It gets the usual answer and no email.
  if (String(form?.get('website') ?? '')) return see(origin, next('sent=1'));
  const email = normEmail(form?.get('email'));
  if (!email) return see(origin, next('error=email'));
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://publish.lefthanddev.com';
  const forId = Number(form?.get('for') ?? '');
  const forMaker = Number.isSafeInteger(forId) && forId > 0 ? forId : null;
  const send = shop ? (to: string, link: string) => {
    const url = new URL(link);
    url.searchParams.set('shop', '1');
    if (returnTo) url.searchParams.set('next', returnTo);
    return sendCardSignInLink(to, url.href, { marketShop: true });
  } : sendCardSignInLink;
  const got = await requestSignInLink(getD1(), req, email, { siteUrl, send, forMaker });
  return see(origin, next(got === 'sent' ? 'sent=1' : got === 'busy' ? 'error=busy' : 'error=send'));
}
