import Choices from '@/components/admin-ui/Choices';
import Link from 'next/link';
import { CaretRight, Plus } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { listListings, type ListingStatus } from '@/lib/private-listings';
import { menuPrice } from '@/lib/format';
import ui from '../admin-ui.module.css';
import styles from '@/components/admin-ui/OrdersList.module.css';

export const metadata = { title: 'Custom' };
export const dynamic = 'force-dynamic';

const STATUS: Record<ListingStatus, string> = { open: 'Link open', paid: 'Paid', expired: 'Expired' };
const day = (sql: string) => new Date(`${sql.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export default async function CustomPage() {
  const listings = await listListings(getD1());
  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Custom</h1>
          <p className={ui.sub}>Private listings for custom prints. Quote by email, then send the customer the link to pay.</p>
        </div>
        {listings.length > 0 && <Link href="/admin/custom/new" className={`${ui.primary} ${ui.headActions}`}>
          <Plus size={16} aria-hidden="true" /> New listing
        </Link>}
      </div>

      {listings.length === 0 ? (
        <div className={ui.empty}>
          <p>No private listings yet. When you have agreed a custom print with someone, make one here and send them its link.</p>
          <Link href="/admin/custom/new" className={ui.primary}><Plus size={16} aria-hidden="true" /> New listing</Link>
        </div>
      ) : (
        <Choices as="ul" noun="listings" className={ui.rows} labels={listings.map(l => l.piece.name)}>
          {listings.map((l) => (
            <li key={l.piece.id} className={ui.row}>
              <Link href={`/admin/custom/${l.piece.id}`} className={`${ui.rowLink} ${styles.order}`}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>{l.piece.name}</span>
                  <span className={styles.badges}>
                    <span className={`${ui.badge} ${l.status === 'open' ? ui.badgeCurrent : l.status === 'expired' ? ui.badgeHidden : ''}`}>{STATUS[l.status]}</span>
                  </span>
                  <span className={`${ui.rowMeta} ${styles.meta}`}>
                    {[l.forNote, l.status === 'open' && l.expiresAt ? `until ${day(l.expiresAt)}` : null].filter(Boolean).join(' · ') || ' '}
                  </span>
                </span>
                <span className={styles.money}>{menuPrice(l.piece.price)}</span>
              </Link>
              <CaretRight size={16} aria-hidden="true" className={styles.caret} />
            </li>
          ))}
        </Choices>
      )}

    </div>
  );
}
