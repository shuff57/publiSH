import { getD1 } from '@/lib/db';
import { getShopStatus } from '@/lib/go-live';
import { listAllMenus } from '@/lib/catalog';
import MenuForm from '@/components/admin-ui/MenuForm';

export const metadata = { title: 'New menu' };
export const dynamic = 'force-dynamic';

export default async function NewMenuPage() {
  const db = getD1();
  const [menus, { live }] = await Promise.all([listAllMenus(db), getShopStatus(db)]);
  return <MenuForm live={live} currentTitle={menus.find((m) => m.status === 'current')?.title} />;
}
