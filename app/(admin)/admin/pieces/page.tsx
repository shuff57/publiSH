import DraftIndex from '@/components/admin-ui/DraftIndex';
import { productGroup } from '@/lib/shop-words';
import { site } from '@/lib/site';
import Choices from '@/components/admin-ui/Choices';
import Link from 'next/link';
import { ProductStart } from '@/components/admin-ui/MenuDraft';
import { getD1 } from '@/lib/db';
import { adminMenuViews, listLoosePieces } from '@/lib/catalog';
import MenuPieceList from '@/components/admin-ui/MenuPieceList';
import type { Course } from '@/lib/catalog-types';
import { MENU_STATE } from '@/lib/product-state';
import ui from '../admin-ui.module.css';
import styles from './pieces.module.css';

export const metadata = { title: 'Products' };
export const dynamic = 'force-dynamic';

const listKey = (courses: Course[]) =>
  JSON.stringify(courses.map((c) => [c.name, c.pieces.map((p) => [p.id, p.name, p.price, p.visible, p.images[0], p.stock])]));

export default async function PiecesPage() {
  const db = getD1();
  const group = productGroup(site());
  const [views, loose] = await Promise.all([adminMenuViews(db), listLoosePieces(db)]);
  const empty = views.length === 0 && loose.length === 0;
  const current = views.find((v) => v.menu.status === 'current');
  const addHref = `/admin/pieces/new${current ? `?menu=${current.menu.id}` : ''}`;

  return (
    <div className={ui.products}>
      <div className={`${ui.head} ${styles.head}`}>
        <h1 className={ui.title}>Products</h1>
      </div>
      <ProductStart href={addHref} actionsClassName={styles.actions}
        addClassName={styles.add}>
        <DraftIndex from="pieces" />
      </ProductStart>
      {empty && (
        <div className={ui.empty}>
          <p>Nothing here yet. Press “Add a product” to put your first one in your shop.</p>
          <Link href="/admin/menus/new" className={ui.secondary}>
            Create a {group.noun}
          </Link>
        </div>
      )}

      <Choices
        noun={group.noun + 's and products'}
        labels={[
          ...views.map(({ menu, pieces }) => [menu.title, ...pieces.map((piece) => piece.name)].join(' ')),
          ...(loose.length ? ['No ' + group.noun + ' ' + loose.map((piece) => piece.name).join(' ')] : []),
        ]}
      >
        {views.map(({ menu, courses, pieces }) => (
          <section key={menu.id} className={ui.group} aria-labelledby={`menu-${menu.id}`}>
            <div className={ui.groupHead}>
              <h2 id={`menu-${menu.id}`} className={ui.groupTitle}>
                <span className={ui.dot} style={{ background: menu.accent }} aria-hidden="true" />
                <span>{menu.title}</span>
                <span className={`${ui.badge} ${menu.status === 'current' ? ui.badgeCurrent : ''}`}>{MENU_STATE[menu.status]}</span>
              </h2>
              {!pieces.length && <Link href={'/admin/menus/' + menu.id} className={ui.secondary}>Edit {group.noun}</Link>}
            </div>
            {pieces.length === 0 ? (
              <div className={ui.empty} style={{ marginTop: 16 }}>
                <p>No products in this {group.noun} yet.</p>
                <Link href={`/admin/pieces/new?menu=${menu.id}`} className={ui.secondary}>
                  Add the first product
                </Link>
              </div>
            ) : (
              <MenuPieceList key={listKey(courses)} menuId={menu.id} status={menu.status} courses={courses} />
            )}
          </section>
        ))}

        {loose.length > 0 && (
          <section className={ui.group} aria-labelledby="loose">
            <div className={ui.groupHead}>
              <h2 id="loose" className={ui.groupTitle}>
                No {group.noun}
              </h2>
            </div>
            <MenuPieceList key={listKey([{ name: '', pieces: loose }])} menuId={null} courses={[{ name: '', pieces: loose }]} />
          </section>
        )}
      </Choices>
      <div className={styles.other}>
        <Link href="/admin/menus">{group.plural}: make a new one, or see the old ones</Link>
        <Link href="/admin/pieces/import">Do you sell on Etsy? Bring your things over</Link>
      </div>
    </div>
  );
}
