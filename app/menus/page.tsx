import { getD1 } from '@/lib/db';
import { builtInMetadata } from '@/lib/site-pages';
import { listPublicMenus } from '@/lib/catalog';
import BuiltPage from '@/components/site-sections/BuiltPage';

// Laid out in Admin → Pages → Past menus.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return builtInMetadata(getD1(), 'menus', 'Past menus');
}

export default async function MenusPage() {
  return <BuiltPage pageKey="menus" title="Past menus" ctx={{ menus: await listPublicMenus(getD1()) }} />;
}
