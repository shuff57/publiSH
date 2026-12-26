import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { sessionEmail, sessionSignIn } from '@/lib/market-cards';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { makersLink } from '@/lib/makers-menu';
import { MARKET_SHOP, marketShopEnabled, shopMessageReturn, shopSignInPath } from '@/lib/market-shop-pilot';

// A free link card on the makers directory (lib/market-cards.ts): enter your email, get a one-time sign-in link to
// the makers market (your card). Every address gets the same answer. ?for=<id>: from a "Made together" request email
// (app/makers/credits), the hosted shop it was about; the link is then for that shop (lib/credits.ts signedInScope),
// so a signed-in card maker is not sent on to their card. publiSH's own site only; never cached or indexed (lib/showcase.ts).
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'A free card on the makers market', robots: { index: false, follow: false }, referrer: 'same-origin' } : {};
}

const ERRORS: Record<string, string> = {
  email: 'That doesn’t look like an email address. Check it and try again.',
  busy: 'Too many links asked for just now. Try again in an hour.',
  send: 'The email didn’t go out. Try again in a minute.',
  link: 'That sign-in link has been used or has run out. Ask for a new one below.',
  signed_out: 'You’re signed out. Ask for a new link below.',
};

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

export default async function NewCardPage({ searchParams }: Props) {
  if (!site().showcase) notFound();
  const q = (await searchParams) ?? {};
  const shop = q.shop === '1' && marketShopEnabled();
  const next = shop ? shopMessageReturn(q.next) : '';
  const forId = typeof q.for === 'string' && /^[1-9]\d{0,11}$/.test(q.for) ? q.for : null;
  if (shop && (await sessionSignIn(getD1(), (await headers()).get('cookie')))) redirect(next || MARKET_SHOP);
  if (!forId && (await sessionEmail(getD1(), (await headers()).get('cookie')))) redirect('/makers/card');
  const error = typeof q.error === 'string' ? ERRORS[q.error] : undefined;
  return (
    <CardShell makers={await makersLink()}>
      <div className={styles.card}>
        {q.sent ? (
          <>
            <h1 className={styles.title}>Check your email</h1>
            <p className={styles.lead} role="status">We’ve sent a sign-in link. It works once, for 15 minutes. If it hasn’t come in a few minutes, look in spam, then ask again.</p>
            <p className={styles.hint}><Link href={shop ? shopSignInPath(next) : '/makers/new'}>Use another address</Link></p>
          </>
        ) : (
          <>
            {q.deleted && <p className={styles.ok} role="status">Deleted, with its photos. Nothing of it is kept.</p>}
            {q.out && <p className={styles.ok} role="status">You’re signed out.</p>}
            <h1 className={styles.title}>{next ? 'Sign in to message the maker' : shop ? 'Open a Makers Market test shop' : 'A free card on the makers market'}</h1>
            <p className={styles.lead}>{next ? 'Use your email to send a private message and come back for the maker’s reply.' : shop
              ? 'Sign in to create a storefront without building a website. This pilot uses Stripe test mode.'
              : 'Sell on Etsy or your own site? A card puts you on publiSH’s makers market with a link to your shop. It’s free. We look at every card before it shows.'}</p>
            <form method="post" action="/api/publish/card/link">
              <div className={styles.row}>
                <label htmlFor="c-email" className="form-label">Your email</label>
                <input id="c-email" name="email" type="email" required maxLength={254} autoComplete="email" className="form-input" />
                <p className={styles.hint}>We send you a sign-in link. No password, no account. Your email is only for these links.</p>
              </div>
              {forId && <input type="hidden" name="for" value={forId} />}
              {shop && <input type="hidden" name="shop" value="1" />}
              {next && <input type="hidden" name="next" value={next} />}
              {/* A field people never see: a form that fills it in is a bot. */}
              <div className={styles.trap} aria-hidden="true">
                <label htmlFor="c-website">Leave this empty</label>
                <input id="c-website" name="website" tabIndex={-1} autoComplete="off" />
              </div>
              {error && <p className={`form-error ${styles.error}`} role="alert">{error}</p>}
              <button type="submit" className={`btn ${styles.submit}`}>Email me a link</button>
            </form>
            {!shop && <p className={styles.note}>
              Already on the makers market? The same link signs you in. If your site is hosted here, <Link href="/makers/join#hosted">list your publiSH site</Link>.
            </p>}
          </>
        )}
      </div>
    </CardShell>
  );
}
