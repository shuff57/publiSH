import { getD1 } from '@/lib/db';
import { builtInMetadata } from '@/lib/site-pages';
import { listPublicMenus } from '@/lib/catalog';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';

// Laid out in Admin → Pages → Past menus.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return builtInMetadata(getD1(), 'menus', shopWords(site()).past);
}

export default async function MenusPage() {
  return <BuiltPage pageKey="menus" title={shopWords(site()).past} ctx={{ menus: await listPublicMenus(getD1()), items: shopWords(site()).items }} share={{ path: '/menus' }} />;
}
