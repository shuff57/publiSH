import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { formatPrice } from '@/lib/utils';
import { ageInDays } from '@/lib/admin-orders';
import { CONTACT_STATUSES, STATUS_LABEL, initials, listPeople } from '@/lib/contacts';
import ui from '../admin-ui.module.css';
import styles from './contacts.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Contacts' };

const FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: 'Everyone' },
  { key: 'unread', label: 'Unread' },
  { key: 'newsletter', label: 'Email list' },
  ...CONTACT_STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s] })),
];
const age = (days: number) => (days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const { status = 'all', q = '' } = await searchParams;
  const filter = FILTERS.some((f) => f.key === status) ? status : 'all';
  const people = await listPeople(getD1(), { q: q.slice(0, 254), status: filter });
  const href = (f: string) => `/admin/contacts?status=${f}${q ? `&q=${encodeURIComponent(q)}` : ''}`;

  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Contacts</h1>
          <p className={ui.sub}>
            Everyone who has bought, reviewed, asked for a restock, joined the email list or written through the contact form,
            one row per email address, most recent first. Tap a person to see their history and keep notes. Messages are kept here for 90 days.
          </p>
        </div>
      </div>

      <div className={styles.tools}>
        <form className={styles.search} action="/admin/contacts" role="search">
          <input type="hidden" name="status" value={filter} />
          <label htmlFor="contacts-q" className="sr-only">Search by name or email</label>
          <input id="contacts-q" name="q" type="search" defaultValue={q} placeholder="Search by name or email" className={ui.input} maxLength={254} />
          <button type="submit" className={ui.secondary}>Search</button>
        </form>
        {filter === 'newsletter' && people.length > 0 && (
          <p className={ui.help}>
            Everyone here confirmed by email. <a href="/api/admin/contacts/newsletter" download>Download the email list (CSV)</a> to
            import into your mail service, and take people off here when they ask or their address stops working.
          </p>
        )}
        <nav className={styles.filters} aria-label="Filter contacts">
          {FILTERS.map((f) => (
            <Link key={f.key} href={href(f.key)} className={ui.preset} aria-current={f.key === filter ? 'page' : undefined}>
              {f.label}
            </Link>
          ))}
        </nav>
      </div>

      {people.length === 0 ? (
        <div className={ui.empty}>
          <p>{q || filter !== 'all' ? 'Nobody matches. Try another search or filter.' : 'No contacts yet. People appear here when they order, review, sign up for a restock or the email list, or send a message.'}</p>
        </div>
      ) : (
        <ul className={ui.rows}>
          {people.map((p) => (
            <li key={p.email} className={ui.row}>
              <Link href={`/admin/contacts/${p.key}`} className={`${ui.rowLink} ${styles.person}`}>
                <span className={styles.avatar} aria-hidden="true">{initials(p.name, p.email)}</span>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>{p.name || p.email}</span>
                  <span className={styles.badges}>
                    <span className={`${ui.badge} ${p.status === 'new' || p.status === 'talking' ? ui.badgeCurrent : ''}`}>{STATUS_LABEL[p.status]}</span>
                    {p.unread > 0 && <span className={`${ui.badge} ${styles.unread}`}>{plural(p.unread, 'new message')}</span>}
                  </span>
                  <span className={`${ui.rowMeta} ${styles.meta}`}>
                    {p.lastAt && <>{age(ageInDays(p.lastAt))} &middot; </>}
                    {p.name && <>{p.email} &middot; </>}
                    {[p.orders && plural(p.orders, 'order'), p.messages && plural(p.messages, 'message'), p.reviews && plural(p.reviews, 'review'), p.restocks && plural(p.restocks, 'restock sign-up'), p.bookings && plural(p.bookings, 'class booking'), p.newsletter && 'on the email list']
                      .filter(Boolean)
                      .join(', ') || 'Account only'}
                  </span>
                </span>
                {p.spent > 0 && <span className={styles.money}>{formatPrice(p.spent)}</span>}
              </Link>
              <CaretRight size={16} aria-hidden="true" className={styles.caret} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
