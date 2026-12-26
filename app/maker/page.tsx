import { getD1 } from '@/lib/db';
import { getPageDoc, loadShopData, typesOf, builtInMetadata } from '@/lib/site-pages';
import PageView from '@/components/site-sections/render';
import MadeTogether from '@/components/MadeTogether';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { pageCredits, publishLink, refreshSoon } from '@/lib/credits-site';
import TryClick from '@/components/site-sections/TryClick';
import { shareTarget } from '@/lib/share-target';
import { firstPhoto } from '@/lib/page-meta-photo';

// Built in Admin → Pages, so rendered per request. Under it, the pieces this maker helped make with other makers on
// publiSH's makers market (lib/credits-site.ts), from the shop's own copy: shown only when there are some.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return builtInMetadata(getD1(), 'maker', shopWords(site()).about);
}

export default async function MakerPage() {
  const db = getD1();
  const doc = await getPageDoc(db, 'maker');
  const title = shopWords(site()).about;
  const [shop, target, credits] = await Promise.all([
    loadShopData(db, typesOf(doc), doc),
    typesOf(doc).has('share') ? shareTarget(db, { path: '/maker', title, image: firstPhoto(doc) }) : Promise.resolve(null),
    site().showcase ? null : pageCredits(db),
  ]);
  if (!site().showcase) void refreshSoon(db, publishLink());
  return (
    <>
      <PageView doc={doc} shop={shop} title={title} ctx={target ? { share: { target } } : {}} />
      <TryClick pageKey="maker" />
      {credits && <MadeTogether items={credits.helped} />}
    </>
  );
}
