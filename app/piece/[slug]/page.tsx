import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getPublicPiece } from '@/lib/catalog';
import { auth } from '@/lib/auth/config';
import { loadPieceCtx } from '@/lib/page-context';
import BuiltPage from '@/components/site-sections/BuiltPage';
import JsonLd from '@/components/JsonLd';
import { productJsonLd } from '@/lib/structured-data';
import { siteOrigin } from '@/lib/page-meta';
import { site } from '@/lib/site';
import { publishLink, refreshSoon } from '@/lib/credits-site';
import { getShareSettings } from '@/lib/share-buttons';
import { shareTarget } from '@/lib/share-target';
import { canonicalAlternates } from '@/lib/canonical';
import { isDropStore, piecePath } from '@/lib/storefront';
import { queryString } from '@/lib/contact-path';

// Every piece page shares one layout, set in Admin → Pages → Piece pages (the page builder); each
// piece fills it with its own photos, words and options.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const found = await getPublicPiece(getD1(), (await params).slug);
  if (!found) return {};
  // An empty short line would blank the site-wide description; fall back to the story, then to the default.
  const { name, short, story } = found.piece;
  const text = (short || story).replace(/\s+/g, ' ').trim();
  return { title: name, description: text ? (text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text) : undefined, ...(await canonicalAlternates(piecePath(site(), found.piece.slug))) };
}

// `product`: asked for by app/product/[slug], a drop shop's own address for its pieces.
export default async function PiecePage({ params, searchParams }: { params: Promise<{ slug: string; product?: boolean }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, product: asProduct } = await params;
  const drop = isDropStore(site());
  // What a visitor's link carries (campaign tags, ?code=) goes with them.
  if (drop && !asProduct) permanentRedirect(`/product/${slug}${queryString((await searchParams) ?? {})}`);
  const db = getD1();
  const found = await getPublicPiece(db, slug);
  if (!found) notFound();
  // A signed-in buyer of this piece (delivered, within 90 days) gets a link to their order's review form.
  const session = await auth();
  const customerId = session?.user?.role === 'customer' && session.user.customerId ? Number(session.user.customerId) : null;
  const piece = await loadPieceCtx(db, found, customerId);
  // "Made together" credits come from the shop's own copy; an old copy is refreshed after the page is sent.
  if (!site().showcase) void refreshSoon(db, publishLink());
  // Share buttons (lib/share-buttons.ts): this page's own address, never the one the visitor came in on.
  const [target, shareSettings] = await Promise.all([
    shareTarget(db, { path: piecePath(site(), found.piece.slug), title: found.piece.name, image: found.piece.images[0] }),
    getShareSettings(db),
  ]);
  // Structured data for search engines (lib/structured-data.ts). A restaurant's dishes are not products.
  const p = found.piece;
  const product =
    site().shopWords === 'food'
      ? null
      : productJsonLd({
          name: p.name,
          slug: p.slug,
          path: piecePath(site(), encodeURIComponent(p.slug)),
          short: p.short,
          story: p.story,
          price: p.price,
          images: p.images,
          available: piece.available,
          madeToOrder: p.stock.kind === 'made-to-order',
          retired: found.menu.status === 'past',
          origin: siteOrigin(),
          brand: site().name,
        });
  return (
    <>
      <JsonLd data={product} />
      <BuiltPage pageKey="piece" title={found.piece.name} ctx={{ piece, ...(drop ? { drop } : {}), ...(target ? { share: { target, inline: shareSettings.products } } : {}) }} />
    </>
  );
}
