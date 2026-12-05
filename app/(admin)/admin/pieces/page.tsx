import Link from 'next/link';
import { Plus } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { adminMenuViews, listLoosePieces } from '@/lib/catalog';
import MenuPieceList from '@/components/admin-ui/MenuPieceList';
import type { Course } from '@/lib/catalog-types';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Pieces' };
export const dynamic = 'force-dynamic';

const listKey = (courses: Course[]) =>
  JSON.stringify(courses.map((c) => [c.name, c.pieces.map((p) => [p.id, p.name, p.price, p.visible, p.images[0], p.stock])]));

const STATUS_LABEL = { current: 'Current', draft: 'Draft', past: 'Past' } as const;

export default async function PiecesPage() {
  const db = getD1();
  const [views, loose] = await Promise.all([adminMenuViews(db), listLoosePieces(db)]);
  const current = views.find((v) => v.menu.status === 'current');
  const addHref = `/admin/pieces/new${current ? `?menu=${current.menu.id}` : ''}`;

  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Pieces</h1>
          <p className={ui.sub}>Tap a piece to edit it. Arrows change the order on the menu card.</p>
        </div>
        <Link href={addHref} className={`${ui.primary} ${ui.headActions}`}>
          <Plus size={16} aria-hidden="true" /> Add a piece
        </Link>
      </div>

      {views.length === 0 && loose.length === 0 && (
        <div className={ui.empty}>
          <p>Nothing here yet. Start with a menu for the season, then add pieces to it.</p>
          <Link href="/admin/menus/new" className={ui.primary}>Create a menu</Link>
        </div>
      )}

      {views.map(({ menu, courses, pieces }) => (
        <section key={menu.id} className={ui.group} aria-labelledby={`menu-${menu.id}`}>
          <div className={ui.groupHead}>
            <h2 id={`menu-${menu.id}`} className={ui.groupTitle}>
              <span className={ui.dot} style={{ background: menu.accent }} aria-hidden="true" />
              {menu.title}
              <span className={`${ui.badge} ${menu.status === 'current' ? ui.badgeCurrent : ''}`}>{STATUS_LABEL[menu.status]}</span>
            </h2>
            <Link href={`/admin/menus/${menu.id}`} className={ui.ghost}>Edit menu</Link>
          </div>
          {pieces.length === 0 ? (
            <div className={ui.empty} style={{ marginTop: 16 }}>
              <p>No pieces on this menu yet.</p>
              <Link href={`/admin/pieces/new?menu=${menu.id}`} className={ui.secondary}>Add the first piece</Link>
            </div>
          ) : (
            <MenuPieceList key={listKey(courses)} menuId={menu.id} courses={courses} />
          )}
        </section>
      ))}

      {loose.length > 0 && (
        <section className={ui.group} aria-labelledby="loose">
          <div className={ui.groupHead}>
            <h2 id="loose" className={ui.groupTitle}>Not on a menu</h2>
          </div>
          <MenuPieceList key={listKey([{ name: '', pieces: loose }])} menuId={null} courses={[{ name: '', pieces: loose }]} />
        </section>
      )}

      <Link href={addHref} className={`${ui.primary} ${ui.fab}`}>
        <Plus size={16} aria-hidden="true" /> Add a piece
      </Link>
    </div>
  );
}
