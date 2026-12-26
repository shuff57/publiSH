import { notFound } from 'next/navigation';
import { getShopStatus } from '@/lib/go-live';
import { getD1 } from '@/lib/db';
import { getPieceById, listAllMenus } from '@/lib/catalog';
import PieceForm from '@/components/admin-ui/PieceForm';
import { productAiCredits } from '@/lib/ai/credits';
import MadeWithPanel from '@/components/admin-ui/MadeWithPanel';
import { site } from '@/lib/site';
import PostThisSlot from '@/components/admin-ui/PostThisSlot';
import ui from '../../admin-ui.module.css';

export const metadata = { title: 'Edit product' };
export const dynamic = 'force-dynamic';

export default async function EditPiecePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = getD1();
  const [piece, menus, { live }] = await Promise.all([getPieceById(db, id), listAllMenus(db), getShopStatus(db)]);
  if (!piece) notFound();
  const { edit } = await searchParams;
  return (
    <PieceForm
      key={piece.id + ':' + (edit ?? '')}
      menus={menus}
      piece={piece}
      live={live}
      startWithPhotos={edit === 'photos'}
      quickEdit={edit === 'quick' || edit === 'count'}
      startWithCount={edit === 'count'}
      aiCredits={await productAiCredits(db)}
    >
      <div className={ui.belowForm}>
        {/* "Made together" credits on publiSH's makers market (lib/credits-site.ts). Never on publiSH's own site. */}
        {!site().showcase && <MadeWithPanel pieceId={piece.id} slug={piece.slug} visible={piece.visible} />}
        {/* "Post this" to haSHtag (lib/post-this.ts): only with the add-on and its key, and only for a piece on the site. */}
        <PostThisSlot kind="piece" item={String(piece.id)} />
      </div>
    </PieceForm>
  );
}
