import { getD1 } from '@/lib/db';
import { listAllMenus } from '@/lib/catalog';
import PieceForm from '@/components/admin-ui/PieceForm';

export const metadata = { title: 'New piece' };
export const dynamic = 'force-dynamic';

export default async function NewPiecePage({ searchParams }: { searchParams: Promise<{ menu?: string }> }) {
  const menus = await listAllMenus(getD1());
  const menu = Number((await searchParams).menu);
  return <PieceForm menus={menus} defaultMenuId={Number.isInteger(menu) && menu > 0 ? menu : null} />;
}
