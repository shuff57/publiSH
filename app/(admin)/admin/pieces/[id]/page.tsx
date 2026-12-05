import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getPieceById, listAllMenus } from '@/lib/catalog';
import PieceForm from '@/components/admin-ui/PieceForm';
import { productAiCredits } from '@/lib/ai/credits';

export const metadata = { title: 'Edit piece' };
export const dynamic = 'force-dynamic';

export default async function EditPiecePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = getD1();
  const [piece, menus] = await Promise.all([getPieceById(db, id), listAllMenus(db)]);
  if (!piece) notFound();
  return <PieceForm menus={menus} piece={piece} aiCredits={await productAiCredits(db)} />;
}
