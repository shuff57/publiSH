import Choices from '@/components/admin-ui/Choices';
import Link from 'next/link';
import { ArrowLeft, CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { formatPrice } from '@/lib/utils';
import { ageInDays } from '@/lib/admin-orders';
import { CONTACT_STATUSES, STATUS_LABEL, initials, listPeople } from '@/lib/contacts';
import ServiceEmailCard from '@/components/admin-ui/ServiceEmailCard';
import { fallbackServiceEmail, forAdmin, getServiceEmail } from '@/lib/service-emails';
import { autoReplyConnected } from '@/lib/form-autoreply';
import { listThreads, needsAnswer, waitingFirst, type Thread } from '@/lib/contact-replies';
import { site, siteTimeZone } from '@/lib/site';
import { formatRecent } from '@/lib/zoned-time';
import { GROUP_LABEL, fragmentEmails, groupFragment, isGroup } from '@/lib/contact-groups';
import { listTags, offeredGroups } from '@/lib/contact-tags';
import AnswerMark from './AnswerMark';
import BulkTag from './BulkTag';
import TagManager from './TagManager';
import ui from '../admin-ui.module.css';
import styles from './contacts.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Messages' };

const FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: 'Everyone' },
  { key: 'unread', label: 'Unread' },
  { key: 'newsletter', label: 'Email list' },
  ...CONTACT_STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s] })),
];
const age = (days: number) => (days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Search = { view?: string; status?: string; q?: string; group?: string; tag?: string };

function Inbox({ threads, tz }: { threads: Thread[]; tz: string }) {
  if (!threads.length) return null;
  return (
    <ul className={styles.inbox}>
      {threads.map((t) => (
        <li key={t.key} data-waiting={needsAnswer(t) || undefined}>
          <Link href={`/admin/contacts/${t.key}`} className={styles.thread}>
            <span className={styles.avatar} aria-hidden="true">{t.initials}</span>
            <span className={styles.threadText}>
              <span className={styles.threadTop}>
                <strong>{t.name || t.email}</strong>
                <span className={styles.when}>
                  <time>{formatRecent(t.at, tz)}</time>
                  {t.unread > 0 && !needsAnswer(t) ? <span className={styles.newMark}>New</span> : <AnswerMark email={t.email} waiting={needsAnswer(t)} days={ageInDays(t.since)} fresh={t.unread > 0} listed />}
                </span>
              </span>
              <span className={styles.preview}>{t.answered && <b>You: </b>}{t.text}</span>
            </span>
            <CaretRight size={20} weight="bold" aria-hidden="true" className={styles.caret} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

// Admin → Messages: what people wrote through the site: first who waits for an answer, the longest wait on top (as on Home),
// then the rest, the newest first. The address book is the list of all people the business
// has heard from, with its filters, groups and tags; a filter in the address opens that half.
export default async function ContactsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  if (sp.view === 'people' || sp.status || sp.q || sp.group || sp.tag) return <People sp={sp} />;
  const db = getD1();
  const threads = await listThreads(db);
  const waiting = waitingFirst(threads), rest = threads.filter((t) => !needsAnswer(t));
  const tz = siteTimeZone();
  // The contact form auto-reply (lib/form-autoreply.ts): only for a site with the shared contact form.
  const reply = site().contactForm ? await getServiceEmail(db, 'form_autoreply', site().name).catch(() => fallbackServiceEmail('form_autoreply', site().name)) : null;
  return (
    <div>
      {/* What people wrote is what this page is for; everyone the business knows is one quiet press away. */}
      <div className={styles.top}>
        <h1 className={ui.title}>Messages</h1>
        <Link href="/admin/contacts?view=people" className={styles.book}>Address book</Link>
      </div>
      {threads.length === 0 ? (
        <div className={ui.empty}><p>No messages yet. When someone writes to you on your site, it shows up here and you can answer it here.</p></div>
      ) : (
        <>
          {waiting.length > 0 && <h2 className={styles.inboxTitle}>To answer{waiting.length > 1 && <small>Longest wait first</small>}</h2>}
          <Inbox threads={waiting} tz={tz} />
          {waiting.length > 0 && rest.length > 0 && <h2 className={styles.inboxTitle}>Everyone else</h2>}
          <Inbox threads={rest} tz={tz} />
        </>
      )}
      <p className={styles.kept}>Messages are kept here for 90 days.</p>
      {reply && (
        <details className={styles.autoreply}>
          <summary>
            <span>A thank-you email for everyone who writes <small>{reply.enabled ? 'On. They get it right away.' : 'Off. They hear from you when you answer.'}</small></span>
          </summary>
          <ServiceEmailCard
            initial={forAdmin(reply)}
            note={
              autoReplyConnected()
                ? undefined
                : site().contactServiceNote
                  ? 'Your contact form already sends its own fixed note, so this one stays off (nobody gets two). Ask us to switch that one off first.'
                  : 'Your contact form doesn’t send its messages to this admin yet, so no reply can go. Ask us to connect it.'
            }
          />
        </details>
      )}
    </div>
  );
}

async function People({ sp }: { sp: Search }) {
  const q = (sp.q ?? '').slice(0, 254);
  const db = getD1();
  // One filter at a time: a ready-made group (lib/contact-groups.ts), a tag, or a status.
  const groups = offeredGroups();
  const group = isGroup(sp.group) && groups.includes(sp.group) ? sp.group : undefined;
  const tags = await listTags(db);
  const tag = !group && sp.tag && /^[1-9][0-9]{0,9}$/.test(sp.tag) && tags.some((t) => t.id === Number(sp.tag)) ? Number(sp.tag) : undefined;
  const filter = !group && !tag && FILTERS.some((f) => f.key === sp.status) ? (sp.status as string) : 'all';
  const people = await listPeople(db, { q, status: filter, group, tag });
  const groupCounts = Object.fromEntries(await Promise.all(groups.map(async (g) => [g, (await fragmentEmails(db, groupFragment(g)).catch(() => new Set())).size] as const)));
  const withQ = (base: string) => `/admin/contacts?${base}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const href = (f: string) => withQ(`status=${f}`);
  const narrowed = filter !== 'all' || !!group || !!tag || !!q;

  return (
    <div>
      <Link href="/admin/contacts" className={ui.back}>
        <ArrowLeft size={16} aria-hidden="true" /> All messages
      </Link>
      <h1 className={ui.title}>Address book</h1>
      <p className={ui.sub}>Everyone who wrote, booked, ordered or joined your email list. Press a name to see their history.</p>

      <div className={styles.tools}>
        <form className={styles.search} action="/admin/contacts" role="search">
          {group ? <input type="hidden" name="group" value={group} /> : tag ? <input type="hidden" name="tag" value={tag} /> : <input type="hidden" name="status" value={filter} />}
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
        <details className={styles.narrow} open={narrowed || undefined}>
          <summary>Show only some people</summary>
          <nav className={styles.filters} aria-label="Filter contacts">
            {FILTERS.map((f) => (
              <Link key={f.key} href={href(f.key)} className={ui.preset} aria-current={!group && !tag && f.key === filter ? 'page' : undefined}>
                {f.label}
              </Link>
            ))}
          </nav>
          {groups.length > 0 && (
            <nav className={styles.filters} aria-label="Ready-made groups">
              <span className={styles.filterLabel} aria-hidden="true">Groups</span>
              {groups.map((g) => (
                <Link key={g} href={withQ(`group=${g}`)} className={ui.preset} aria-current={g === group ? 'page' : undefined}>
                  {GROUP_LABEL[g]}
                  <span className={styles.count}>{groupCounts[g]}</span>
                </Link>
              ))}
            </nav>
          )}
          {tags.length > 0 && (
            <nav className={styles.filters} aria-label="Tags">
              <span className={styles.filterLabel} aria-hidden="true">Tags</span>
              {tags.map((t) => (
                <Link key={t.id} href={withQ(`tag=${t.id}`)} className={ui.preset} aria-current={t.id === tag ? 'page' : undefined}>
                  {t.name}
                  <span className={styles.count}>{t.count}</span>
                </Link>
              ))}
            </nav>
          )}
        </details>
        {narrowed && people.length > 0 && (
          <BulkTag filter={{ status: filter, group, tag: tag ? String(tag) : undefined, q }} shown={people.length} allTags={tags.map((t) => ({ id: t.id, name: t.name }))} />
        )}
      </div>

      {people.length === 0 ? (
        <div className={ui.empty}>
          <p>{q || filter !== 'all' ? 'Nobody matches. Try another search or filter.' : 'Nobody yet. People appear here when they order, review, sign up for a restock or the email list, or send a message.'}</p>
        </div>
      ) : (
        <Choices as="ul" noun="people" className={ui.rows} key={JSON.stringify([filter, group, tag, q])}>
          {people.map((p) => (
            <li key={p.email} className={ui.row}>
              <Link href={`/admin/contacts/${p.key}`} className={`${ui.rowLink} ${styles.person}`}>
                <span className={styles.avatar} aria-hidden="true">{initials(p.name, p.email)}</span>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>{p.name || p.email}</span>
                  <span className={styles.badges}>
                    {p.unread > 0
                      ? <span className={`${ui.badge} ${styles.unread}`}>{plural(p.unread, 'new message')}</span>
                      : <span className={`${ui.badge} ${p.status === 'new' || p.status === 'talking' ? ui.badgeCurrent : ''}`}>{STATUS_LABEL[p.status]}</span>}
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
        </Choices>
      )}

      <details className={styles.manager}>
        <summary>Tags ({tags.length})</summary>
        <TagManager tags={tags} />
      </details>
    </div>
  );
}
