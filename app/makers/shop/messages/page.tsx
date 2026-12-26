import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { getD1 } from '@/lib/db';
import { sessionSignIn } from '@/lib/market-cards';
import { makersLink } from '@/lib/makers-menu';
import { ownedMarketShop, publicMarketShop } from '@/lib/market-shop';
import { publicShopListing } from '@/lib/market-shop-catalog';
import { existingShopThread, shopMessages, shopThread, shopThreads } from '@/lib/market-shop-messages';
import { MARKET_SHOP, marketShopEnabled, shopListingValid, shopMessagePath, shopSignInPath, shopSlugValid, shopUuidValid } from '@/lib/market-shop-pilot';
import { site } from '@/lib/site';
import { ShopNavigation } from '../shop-ui';
import css from '../shop.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Makers Market messages', robots: { index: false, follow: false } };

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

export default async function MarketShopMessages({ searchParams }: { searchParams: Promise<{ thread?: string; shop?: string; item?: string; notice?: string }> }) {
  if (!site().showcase || !marketShopEnabled()) notFound();
  const query = await searchParams;
  const inbox = MARKET_SHOP + '/messages';
  const target = shopSlugValid(query.shop) && shopListingValid(query.item) ? { shop: query.shop, item: query.item } : null;
  const db = getD1();
  const session = await sessionSignIn(db, (await headers()).get('cookie'));
  if (!session) {
    const destination = target ? shopMessagePath(target.shop, target.item) : shopUuidValid(query.thread) ? inbox + '?thread=' + query.thread : inbox;
    redirect(shopSignInPath(destination));
  }
  const [seller, threads] = await Promise.all([ownedMarketShop(db, session.email), shopThreads(db, session.email)]);
  if (target) {
    const existing = await existingShopThread(db, session.email, target.shop, target.item);
    if (existing) redirect(inbox + '?thread=' + existing.id);
  }
  const slug = target?.shop;
  const listing = target ? await publicShopListing(db, target.shop, target.item) : null;
  if (target && !listing) notFound();
  const shop = slug ? await publicMarketShop(db, slug) : null;
  const thread = shopUuidValid(query.thread) ? await shopThread(db, session.email, query.thread) : null;
  if (query.thread && !thread) notFound();
  const messages = thread ? await shopMessages(db, session.email, thread.id) : [];
  const own = shop && shop.slug === seller?.slug;
  const showComposer = !!thread || (!!listing && !own);
  return (
    <CardShell wide makers={await makersLink()}>
      <section className={styles.card}>
        <h1 className={styles.title}>Messages</h1>
        <ShopNavigation current="messages" seller={!!seller} />
        <div className={css.split}>
          <div>
            <h2 className={styles.sub}>Conversations</h2>
            {threads.length === 0 ? <p>No conversations yet.</p> : (
              <ul className={css.rows}>
                {threads.map((item) => (
                  <li key={item.id}>
                    <Link href={inbox + '?thread=' + item.id} aria-current={thread?.id === item.id ? 'page' : undefined}>
                      {item.listing_name}
                    </Link>
                    <p className={styles.hint}>{item.seller ? 'Buyer conversation' : item.shop_name} · {date.format(item.updated_at * 1000)} UTC</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            {thread && (
              <>
                <h2 className={styles.sub}>{thread.listing_name}</h2>
                <p className={styles.hint}>{thread.seller ? 'Private conversation with a buyer' : thread.shop_name}</p>
                <ol className={css.messages} aria-label="Conversation messages">
                  {messages.map((message) => {
                    const mine = message.from_seller === thread.seller;
                    return (
                      <li key={message.id} data-mine={mine || undefined}>
                        <strong>{mine ? 'You' : thread.seller ? 'Buyer' : 'Maker'}</strong>
                        <p className={css.description}>{message.body}</p>
                        <p className={styles.hint}>{date.format(message.sent_at * 1000)} UTC</p>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
            {listing && <h2 className={styles.sub}>{listing.name}</h2>}
            {own && !thread && <p>This is your listing. Buyer messages will appear in Conversations.</p>}
            {!thread && !listing && <p>Choose a conversation, or message a maker from a listing.</p>}
            {showComposer && (
              <form className={css.reply} method="post" action="/api/makers/shop/messages">
                {thread ? <input type="hidden" name="thread" value={thread.id} /> : listing && (
                  <>
                    <input type="hidden" name="shop" value={listing.shop_slug} />
                    <input type="hidden" name="item" value={listing.id} />
                  </>
                )}
                <div className={styles.row}>
                  <label htmlFor="message" className="form-label">{thread ? 'Reply' : 'Message the maker'}</label>
                  <textarea id="message" name="body" className="form-input" rows={4} required maxLength={2000} />
                </div>
                {query.notice === 'sent' && <p role="status">Message sent.</p>}
                {query.notice === 'busy' && <p role="alert">Too many messages. Try again in an hour.</p>}
                {query.notice === 'invalid' && <p role="alert">Enter a message of up to 2,000 characters.</p>}
                <button className="btn" type="submit">Send message</button>
              </form>
            )}
          </div>
        </div>
      </section>
    </CardShell>
  );
}
