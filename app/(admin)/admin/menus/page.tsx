import Link from 'next/link';
import { Plus } from '@phosphor-icons/react/dist/ssr';
import Photo from '@/components/Photo';
import { getD1 } from '@/lib/db';
import { listAllMenus } from '@/lib/catalog';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Menus' };
export const dynamic = 'force-dynamic';

const STATUS_LABEL = { current: 'Current', draft: 'Draft', past: 'Past' } as const;

export default async function MenusAdminPage() {
  const menus = await listAllMenus(getD1());

  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Menus</h1>
          <p className={ui.sub}>One menu is current at a time. Build the next one as a draft, then make it current.</p>
        </div>
        <Link href="/admin/menus/new" className={`${ui.primary} ${ui.headActions}`}>
          <Plus size={16} aria-hidden="true" /> New menu
        </Link>
      </div>

      {menus.length === 0 ? (
        <div className={ui.empty}>
          <p>No menus yet. Create the first one for this season.</p>
          <Link href="/admin/menus/new" className={ui.primary}>Create a menu</Link>
        </div>
      ) : (
        <ul className={ui.rows}>
          {menus.map((m) => (
            <li key={m.id} className={ui.row}>
              <Link href={`/admin/menus/${m.id}`} className={ui.rowLink}>
                <span className={ui.thumb}>
                  <Photo src={m.cover} alt="" ratio="4 / 5" sizes="56px" />
                </span>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>
                    <span className={ui.dot} style={{ background: m.accent, display: 'inline-block', marginRight: 8 }} aria-hidden="true" />
                    {m.title}
                  </span>
                  <span className={ui.rowMeta}>
                    <span className={`${ui.badge} ${m.status === 'current' ? ui.badgeCurrent : ''}`}>{STATUS_LABEL[m.status]}</span>{' '}
                    {m.pieceCount} {m.pieceCount === 1 ? 'piece' : 'pieces'}{m.served ? ` · ${m.served}` : ''}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Link href="/admin/menus/new" className={`${ui.primary} ${ui.fab}`}>
        <Plus size={16} aria-hidden="true" /> New menu
      </Link>
    </div>
  );
}
