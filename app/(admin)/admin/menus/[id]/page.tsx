import { hasOrderPolicies } from '@/lib/legal';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getShopStatus } from '@/lib/go-live';
import { getArtistCollection } from '@/lib/artist-picks';
import { listAllMenus } from '@/lib/catalog';
import MenuForm from '@/components/admin-ui/MenuForm';

export const metadata = { title: 'Edit menu' };
export const dynamic = 'force-dynamic';

export default async function EditMenuPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = getD1();
  const [menus, { live }] = await Promise.all([listAllMenus(db), getShopStatus(db)]);
  const menu = menus.find((m) => m.id === id);
  if (!menu) notFound();
  const allowPick = hasOrderPolicies();
  const pick = allowPick ? await getArtistCollection(db, menu.id) : null;
  return (
    <MenuForm
      live={live}
      pickEnabled={!!pick?.enabled}
      allowPick={allowPick}
      menu={menu}
      pieceCount={menu.pieceCount}
      currentTitle={menus.find((m) => m.status === 'current')?.title}
    />
  );
}
