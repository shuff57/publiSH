import { getD1 } from '@/lib/db';
import { getShopStatus } from '@/lib/go-live';
import { listAllMenus } from '@/lib/catalog';
import PieceForm from '@/components/admin-ui/PieceForm';
import { productAiCredits } from '@/lib/ai/credits';

export const metadata = { title: 'New product' };
export const dynamic = 'force-dynamic';

export default async function NewPiecePage({ searchParams }: { searchParams: Promise<{ menu?: string }> }) {
  const db = getD1();
  const [menus, { live }, aiCredits] = await Promise.all([listAllMenus(db), getShopStatus(db), productAiCredits(db)]);
  const menu = Number((await searchParams).menu);
  return <PieceForm menus={menus} live={live} defaultMenuId={Number.isInteger(menu) && menu > 0 ? menu : null} aiCredits={aiCredits} />;
}
