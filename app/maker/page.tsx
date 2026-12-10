import { getD1 } from '@/lib/db';
import { getPageDoc, loadShopData, typesOf, builtInMetadata } from '@/lib/site-pages';
import PageView from '@/components/site-sections/render';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';

// Built in Admin → Pages, so rendered per request.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return builtInMetadata(getD1(), 'maker', shopWords(site()).about);
}

export default async function MakerPage() {
  const db = getD1();
  const doc = await getPageDoc(db, 'maker');
  const shop = await loadShopData(db, typesOf(doc));
  return <PageView doc={doc} shop={shop} title={shopWords(site()).about} />;
}
