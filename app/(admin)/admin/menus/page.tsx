import DraftIndex from '@/components/admin-ui/DraftIndex';
import { productGroup } from '@/lib/shop-words';
import { site } from '@/lib/site';
import { MenuDraftHint } from '@/components/admin-ui/MenuDraft';
import Choices from '@/components/admin-ui/Choices';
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
  const group = productGroup(site());
  const menus = await listAllMenus(getD1());

  const current = menus.find(m => m.status === 'current');
  const others = menus.filter(m => m !== current);
  const row = (m: typeof menus[number]) => (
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
            {m.pieceCount} {m.pieceCount === 1 ? 'product' : 'products'}{m.served ? ` · ${m.served}` : ''}
          </span>
          <MenuDraftHint id={m.id} title={m.title} noun={group.noun} />
        </span>
      </Link>
    </li>
  );

  return (
    <div className={ui.menus}>
      <div className={ui.menuHeader}>
        <h1 className={ui.title}>{group.plural}</h1>
        <Link href="/admin/menus/new" className={menus.length ? ui.secondary : ui.primary}>
          <Plus size={16} aria-hidden="true" /> <MenuDraftHint noun={group.noun} />
        </Link>
      </div>
      <div className={ui.head}>
        <p className={ui.sub}>Only one {group.noun} can be current.</p>
        <DraftIndex from="menus" />
      </div>
      {current && <ul className={ui.rows}>{row(current)}</ul>}
      {others.length > 0 && (
        <Choices as="ul" noun={group.noun + 's'} className={ui.rows} pageSize={2} labels={others.map(m => m.title)}>
          {others.map(row)}
        </Choices>
      )}
    </div>
  );
}
