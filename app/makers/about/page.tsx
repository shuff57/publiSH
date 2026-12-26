import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { site } from '@/lib/site';
import { MakersShell, makersMetadata, makersStyles as styles } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';

// How the makers directory works, and its three promises in full. Each promise says only what publiSH does today
// (docs: makers directory design, "The three promises"). publiSH's own site only.
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? makersMetadata('How the makers market works', 'Who is listed, what we promise makers and buyers, and how a shop joins.', '/makers/about') : {};
}

export default async function MakersAboutPage() {
  if (!site().showcase) notFound();
  return (
    <MakersShell makers={await makersLink()}>
      <div className={styles.wrap}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>
            <Link href="/makers">Makers market</Link>
          </p>
          <h1 className={styles.title}>How the makers market works</h1>
          <p className={styles.lead}>A list of small shops run by the people who make the work. It helps you find them; it doesn’t sell anything itself.</p>
        </header>
        <div className={styles.prose}>
          <h2>1. Made by a real person</h2>
          <p>
            Every shop here belongs to someone who makes what they sell. We look at each shop before it is listed, and we take a shop off if it
            isn’t what it says. Makers write how their work is made: the tools they use, and whether any of it is made or pictured with AI.
          </p>
          <h2>2. Your work is not training data</h2>
          <p>
            We don’t train AI on anything listed here, and we don’t sell or license it to anyone for that. While a shop is listed, Ask AI is
            off on its site, so nothing on it is sent to an AI provider by us.
          </p>
          <p>
            A public page can still be copied by someone who ignores the rules, and no website can stop that completely. We only promise what we
            can keep.
          </p>
          <h2>3. You buy from the maker</h2>
          <p>
            Every piece links to the maker’s own shop. You pay the maker there, not a middleman, and the directory takes no cut of the sale. Questions about
            an order go to the maker.
          </p>
          <h2>How a shop is listed</h2>
          <ol>
            <li>A maker with a publiSH site ticks “List my shop” in their site’s settings, picks a craft and says how the work is made.</li>
            <li>Once a day, publiSH reads that shop’s card from the maker’s own site: its name, the maker’s photo and a few words, and up to 8 pieces.</li>
            <li>We look at the shop, and it shows here once it is approved.</li>
          </ol>
          <p>
            Photos stay on the maker’s site and are shown from there; nothing is copied. When a maker turns the listing off, their shop leaves the
            market at the next daily read.
          </p>
          <p>
            Already on publiSH? Tick “List my shop” in your site’s Admin → Settings. Not yet? <Link href="/start">Start your site</Link>.
          </p>
          <p>
            Selling somewhere else? A free card lists your craft with a link to your own shop. <Link href="/makers/join">See how a free card works</Link>.
          </p>
        </div>
      </div>
    </MakersShell>
  );
}
