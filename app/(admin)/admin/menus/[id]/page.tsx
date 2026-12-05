import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { listAllMenus } from '@/lib/catalog';
import MenuForm from '@/components/admin-ui/MenuForm';

export const metadata = { title: 'Edit menu' };
export const dynamic = 'force-dynamic';

export default async function EditMenuPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const menus = await listAllMenus(getD1());
  const menu = menus.find((m) => m.id === id);
  if (!menu) notFound();
  return <MenuForm menu={menu} pieceCount={menu.pieceCount} hasCurrent={menus.some((m) => m.status === 'current')} />;
}
