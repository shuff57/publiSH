import { getD1 } from '@/lib/db';
import { listAllMenus } from '@/lib/catalog';
import PieceForm from '@/components/admin-ui/PieceForm';
import { productAiCredits } from '@/lib/ai/credits';

export const metadata = { title: 'New piece' };
export const dynamic = 'force-dynamic';

export default async function NewPiecePage({ searchParams }: { searchParams: Promise<{ menu?: string }> }) {
  const db = getD1();
  const menus = await listAllMenus(db);
  const menu = Number((await searchParams).menu);
  return <PieceForm menus={menus} defaultMenuId={Number.isInteger(menu) && menu > 0 ? menu : null} aiCredits={await productAiCredits(db)} />;
}
