import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { site } from '@/lib/site';
import { CARD_PIECES_MAX } from '@/lib/market-cards-shared';
import { MakersShell, makersMetadata, makersStyles as styles } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';
import { MARKET_SHOP, marketShopEnabled } from '@/lib/market-shop-pilot';

// An invitation to makers (owner, 2026-12-12), above all to those leaving a big marketplace over how it uses their
// work: why list here, how a free card works (app/makers/new, lib/market-cards.ts), and what else a listed maker can
// do. Every line says only what publiSH does today. publiSH's own site only; in the gate and sitemap through
// MARKET_PATHS (lib/market-crafts.ts).
export const dynamic = 'force-dynamic';

const TITLE = 'Join the Makers Market';
const DESCRIPTION =
  'List your publiSH site or create a free card for a shop you host elsewhere. People buy from your own shop, and the directory takes no commission.';

export function generateMetadata(): Metadata {
  return site().showcase ? makersMetadata(TITLE, DESCRIPTION, '/makers/join') : {};
}

const WHY = [
  {
    title: 'Your work is not training data',
    text: [
      'We don’t train AI on your work, and we don’t sell or license it to anyone for that.',
      'On these makers pages we also ask AI training crawlers to stay away in our robots.txt, and turn away the ones that say who they are. That is a request, and a scraper that hides what it is can still get through, so we only promise what we can keep.',
    ],
  },
  {
    title: 'You keep your customers',
    text: ['Every piece links to your own shop. People buy from you there, not from us, and their questions come to you.'],
  },
  {
    title: 'No commission',
    text: ['A card is free, and the directory takes nothing from your sales.'],
  },
  {
    title: 'A real person approves every maker',
    text: ['We look at every card by hand before it shows, and we take a shop off if it isn’t what it says.'],
  },
] as const;

function Actions() {
  return (
    <div className={styles.actions}>
      <Link href="/makers/new" className="btn">Get your free card</Link>
      <p className={styles.fine}>
        <Link href="#hosted">List your publiSH site</Link>
      </p>
    </div>
  );
}

export default async function MakersJoinPage() {
  if (!site().showcase) notFound();
  return (
    <MakersShell makers={await makersLink()}>
      <div className={styles.wrap}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>
            <Link href="/makers">Makers market</Link>
          </p>
          <h1 className={styles.title}>Show your work without giving it away</h1>
          <p className={styles.lead}>
            List your publiSH site or make a free card for your shop on Etsy or elsewhere. People buy from your own shop.
          </p>
          <Actions />
          {marketShopEnabled() && <p className={styles.more}><a href={MARKET_SHOP}>Open a test shop without a website</a></p>}
        </header>

        <section id="hosted" className={styles.joinSection} aria-labelledby="hosted-title">
          <h2 id="hosted-title" className={styles.promisesTitle}>Already hosted on publiSH?</h2>
          <ol className={styles.promiseList}>
            <li className={styles.promise}>
              <h3>Open your site’s settings</h3>
              <p><Link href="/login">Sign in to publiSH</Link> or use your site’s usual admin sign-in. Go to Admin → Settings → Makers market.</p>
            </li>
            <li className={styles.promise}>
              <h3>Save your listing</h3>
              <p>Choose your craft and describe how you make your work. We read your site’s listing and review it before it appears in the market.</p>
            </li>
          </ol>
        </section>

        <section className={styles.joinSection} aria-labelledby="why-title">
          <h2 id="why-title" className={styles.promisesTitle}>Why list here</h2>
          <ul className={styles.reasons}>
            {WHY.map((w) => (
              <li key={w.title} className={styles.reason}>
                <h3>{w.title}</h3>
                {w.text.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.joinSection} aria-labelledby="how-title">
          <h2 id="how-title" className={styles.promisesTitle}>How a free card works</h2>
          <ol className={styles.promiseList}>
            <li className={styles.promise}>
              <h3>Sign in with your email</h3>
              <p>We email you a sign-in link. There’s no password to make or remember.</p>
            </li>
            <li className={styles.promise}>
              <h3>Fill in your card</h3>
              <p>
                Pick your craft, write a few lines and how your work is made, and add your shop link. Add up to {CARD_PIECES_MAX} pieces by
                hand, or bring them in from your Etsy listings file.
              </p>
            </li>
            <li className={styles.promise}>
              <h3>We look at it</h3>
              <p>We look at every card by hand. Once it’s approved, it shows on the makers market.</p>
            </li>
          </ol>
        </section>

        <section className={styles.joinSection} aria-labelledby="listed-title">
          <h2 id="listed-title" className={styles.promisesTitle}>Once you’re listed</h2>
          <ul className={styles.reasons}>
            <li className={styles.reason}>
              <h3>The collab board</h3>
              <p>Find other makers to make things with. Post an idea, or answer someone else’s.</p>
            </li>
            <li className={styles.reason}>
              <h3>“Made together” credits</h3>
              <p>Mark a piece you made with another maker on the market. Once they say yes, it shows both your names, on your page and on theirs.</p>
            </li>
          </ul>
        </section>

        <section className={styles.joinEnd} aria-labelledby="start-title">
          <h2 id="start-title" className={styles.promisesTitle}>Want publiSH to host your site?</h2>
          <p className={styles.fine}>
            You can <Link href="/join">move your whole shop to publiSH</Link>. Hosting is invite only, so <Link href="/start">ask for an invite</Link>.
          </p>
          <p className={styles.more}>
            <Link href="/makers/about">How the makers market works →</Link>
          </p>
        </section>
      </div>
    </MakersShell>
  );
}
