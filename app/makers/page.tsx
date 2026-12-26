import type { Metadata } from 'next';
import Link from 'next/link';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { craftCounts, listedMakers } from '@/lib/market';
import { shownCredits } from '@/lib/credits';
import CustomPage, { generateMetadata as customMetadata } from '@/app/[slug]/page';
import { CraftChips, MakerGrid, MakersShell, makersMetadata, makersStyles as styles, Promises, togetherIds } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';
import { MARKET_SHOP, marketShopEnabled } from '@/lib/market-shop-pilot';

// The makers directory (lib/market.ts): every listed maker, newest approval first, with a chip per craft. A page of
// publiSH's own site only. On any other site /makers is the owner's own address (lib/page-slugs.ts
// SHOWCASE_ONLY_SLUGS): a page they make there is drawn as app/[slug] would. Read per request, so a maker the owner
// hides is gone at once.
export const dynamic = 'force-dynamic';

const OWN = { params: Promise.resolve({ slug: 'makers' }), searchParams: Promise.resolve({}) };

export async function generateMetadata(): Promise<Metadata> {
  if (!site().showcase) return customMetadata(OWN);
  // Until enough makers are listed to show Makers in the menu, the page stays reachable by its address but out of search.
  return makersMetadata('Makers', 'Candles, wood, ceramics and more, each made by a real person and sold from their own shop.', '/makers', await makersLink());
}

export default async function MakersPage() {
  if (!site().showcase) return CustomPage(OWN);
  const db = getD1();
  const [makers, counts, credits] = await Promise.all([listedMakers(db), craftCounts(db), shownCredits(db)]);
  return (
    <MakersShell makers={await makersLink()}>
      <div className={styles.wrap}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>Makers market</p>
          <h1 className={styles.title}>Things made by real people</h1>
          <p className={styles.lead}>Small shops that make what they sell. Find one you like, and buy from the maker on their own site.</p>
          {marketShopEnabled() && <p className={styles.more}><Link href={MARKET_SHOP + '/browse'}>Browse Makers Market listings</Link></p>}
          {makers.length > 0 && (
            <p className={styles.more}><Link href="/makers/join">List your work</Link></p>
          )}
        </header>
        <CraftChips counts={counts} />
        <MakerGrid makers={makers} together={togetherIds(credits)} />
        <Promises />
      </div>
    </MakersShell>
  );
}
