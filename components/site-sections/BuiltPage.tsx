import { getD1 } from '@/lib/db';
import { getPageDoc, loadShopData, typesOf } from '@/lib/site-pages';
import type { PageKey } from './defaults';
import type { PageCtx } from './context';
import PageView from './render';
import { shareTarget } from '@/lib/share-target';
import { firstPhoto } from '@/lib/page-meta-photo';

/**
 * A built-in page as laid out in Admin → Pages: its published layout (or the original one), with
 * the route's own part passed in. On fixed pages (cart, checkout, policies) `children` is that part;
 * the owner can add sections above and below it but never change it.
 * `share`: this page's own address, for a Share section on it (lib/share-buttons.ts); without it, none shows.
 */
export default async function BuiltPage({
  pageKey,
  title,
  ctx = {},
  share,
  children,
}: {
  pageKey: PageKey;
  title: string;
  ctx?: PageCtx;
  share?: { path: string; image?: string };
  children?: React.ReactNode;
}) {
  const db = getD1();
  const doc = await getPageDoc(db, pageKey);
  const [shop, target] = await Promise.all([
    loadShopData(db, typesOf(doc), doc),
    share && !ctx.share && typesOf(doc).has('share') ? shareTarget(db, { path: share.path, title, image: share.image || firstPhoto(doc) }) : Promise.resolve(null),
  ]);
  const withShare = target ? { ...ctx, share: { target } } : ctx;
  return <PageView doc={doc} shop={shop} title={title} ctx={children ? { ...withShare, core: children } : withShare} />;
}
