import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getMenuView } from '@/lib/catalog';
import { pieceRatings } from '@/lib/guest-book';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { canonicalAlternates } from '@/lib/canonical';

// Every past menu page shares one layout, set in Admin → Pages → Past menu pages.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const view = await getMenuView(getD1(), (await params).slug);
  return view ? { title: view.menu.title, ...(await canonicalAlternates(`/menus/${view.menu.slug}`)) } : {};
}

export default async function PastMenuPage({ params }: { params: Promise<{ slug: string }> }) {
  const view = await getMenuView(getD1(), (await params).slug);
  if (!view) notFound();
  if (view.menu.status === 'current') redirect('/#menu');
  const ratings = Object.fromEntries(await pieceRatings(getD1(), view.pieces.map((p) => p.id)));
  return <BuiltPage pageKey="pastMenu" title={view.menu.title} ctx={{ pastMenu: { view, ratings } }} share={{ path: `/menus/${view.menu.slug}`, image: view.menu.cover ?? undefined }} />;
}
