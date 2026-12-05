import { getD1 } from '@/lib/db';
import { listAllMenus } from '@/lib/catalog';
import MenuForm from '@/components/admin-ui/MenuForm';

export const metadata = { title: 'New menu' };
export const dynamic = 'force-dynamic';

export default async function NewMenuPage() {
  const menus = await listAllMenus(getD1());
  return <MenuForm hasCurrent={menus.some((m) => m.status === 'current')} />;
}
