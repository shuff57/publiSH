import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { listedMaker } from '@/lib/market';
import { shownCreditsFor } from '@/lib/credits';
import { craftOf, makerPath } from '@/lib/market-crafts';
import { MakersShell, MakerView, makersMetadata } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';

// One maker on the makers directory: their photo, words, how it's made, a few pieces and a link to their shop. Only a
// listed maker has a page; a pending or hidden one is the same 404 as an unknown one. publiSH's own site only.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

const okSlug = (s: string) => /^[a-z0-9-]{1,63}$/.test(s);

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  if (!site().showcase || !okSlug(slug)) return {};
  const m = await listedMaker(getD1(), slug).catch(() => null);
  if (!m) return {};
  const craft = craftOf(m.craft)?.label.toLowerCase() ?? 'maker';
  return makersMetadata(m.name, m.blurb || `${m.name}, ${craft}${m.town ? ` in ${m.town}` : ''}, on publiSH’s makers market.`, makerPath(m.slug));
}

export default async function MakerPage({ params }: Params) {
  const { slug } = await params;
  if (!site().showcase || !okSlug(slug)) notFound();
  const db = getD1();
  const m = await listedMaker(db, slug).catch(() => null);
  if (!m) notFound();
  const credits = await shownCreditsFor(db, m.id);
  return (
    <MakersShell makers={await makersLink()}>
      <MakerView m={m} credits={credits} />
    </MakersShell>
  );
}
