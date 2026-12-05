import { getD1 } from '@/lib/db';
import { getPageDoc, loadShopData, typesOf, builtInMetadata } from '@/lib/site-pages';
import PageView from '@/components/site-sections/render';
import { site } from '@/lib/site';
import PublishPage, { publishMetadata } from '@/components/showcase/PublishPage';

// Built in Admin → Pages (the page builder); until the owner publishes a change it shows the
// built-in layout (components/site-sections/defaults.ts). Rendered per request.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  // publiSH's own home page on the showcase Worker (lib/showcase.ts).
  if (site().showcase) return publishMetadata('home');
  return builtInMetadata(getD1(), 'home', undefined);
}

export default async function HomePage() {
  if (site().showcase) return <PublishPage pageKey="home" />;
  const db = getD1();
  const doc = await getPageDoc(db, 'home');
  const shop = await loadShopData(db, typesOf(doc));
  return <PageView doc={doc} shop={shop} title={site().name} />;
}
