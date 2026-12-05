import { getD1 } from '@/lib/db';
import { getPageDoc, loadShopData, typesOf } from '@/lib/site-pages';
import type { PageKey } from './defaults';
import type { PageCtx } from './context';
import PageView from './render';

/**
 * A built-in page as laid out in Admin → Pages: its published layout (or the original one), with
 * the route's own part passed in. On fixed pages (cart, checkout, policies) `children` is that part;
 * the owner can add sections above and below it but never change it.
 */
export default async function BuiltPage({ pageKey, title, ctx = {}, children }: { pageKey: PageKey; title: string; ctx?: PageCtx; children?: React.ReactNode }) {
  const db = getD1();
  const doc = await getPageDoc(db, pageKey);
  const shop = await loadShopData(db, typesOf(doc));
  return <PageView doc={doc} shop={shop} title={title} ctx={children ? { ...ctx, core: children } : ctx} />;
}
