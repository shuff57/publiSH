import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { craftCounts, listedMakers } from '@/lib/market';
import { shownCredits } from '@/lib/credits';
import { craftOf } from '@/lib/market-crafts';
import { CraftChips, MakerGrid, MakersShell, makersMetadata, makersStyles as styles, Promises, togetherIds } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';

// One craft of the makers directory (/makers/candles, ...): its listed makers. Only the crafts on the fixed list
// (lib/market-crafts.ts) have a page; publiSH's own site only.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ craft: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const c = craftOf((await params).craft);
  if (!site().showcase || !c) return {};
  return makersMetadata(c.heading, `The ${c.who} on publiSH’s makers market, each selling from their own shop.`, `/makers/${c.slug}`);
}

export default async function CraftPage({ params }: Params) {
  const c = craftOf((await params).craft);
  if (!site().showcase || !c) notFound();
  const db = getD1();
  const [makers, counts, credits] = await Promise.all([listedMakers(db, c.slug), craftCounts(db), shownCredits(db)]);
  return (
    <MakersShell makers={await makersLink()}>
      <div className={styles.wrap}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>
            <Link href="/makers">Makers market</Link>
          </p>
          <h1 className={styles.title}>{c.heading}</h1>
          <p className={styles.lead}>The {c.who} listed here, each selling from their own shop.</p>
        </header>
        <CraftChips counts={counts} current={c.slug} />
        <MakerGrid makers={makers} craft={c.slug} together={togetherIds(credits)} />
        <Promises />
      </div>
    </MakersShell>
  );
}
