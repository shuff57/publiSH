import Link from 'next/link';
import ui from '../admin-ui.module.css';
import listStyles from '@/components/admin-ui/Choices.module.css';
import Choices from '@/components/admin-ui/Choices';
import { getD1 } from '@/lib/db';
import { loadPrivacyRequests, dueLabel, PRIVACY_REQUEST_SAID, PRIVACY_RESPONSE_DAYS } from '@/lib/privacy-requests';
import NewRequestForm from './NewRequestForm';
import DoneButton from './DoneButton';
import DeleteDataButton from './DeleteDataButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Privacy requests — Admin' };

export default async function PrivacyRequestsPage() {
  const loaded = await loadPrivacyRequests(getD1());
  if (!loaded.ok) {
    return (
      <div>
        <h1 className={ui.title}>Privacy requests</h1>
        <p role="alert" className="form-error">{loaded.error}</p>
      </div>
    );
  }
  const requests = loaded.requests;
  const open = requests.filter((r) => r.status === 'open');
  const done = requests.filter((r) => r.status === 'done');

  return (
    <div>
      <div className={ui.head}>
        <div>
        <h1 className={ui.title}>Privacy requests</h1>
        <p className={ui.sub}>
          People may ask for a copy of what your site holds about them, or ask you to delete or correct it. Answer within {PRIVACY_RESPONSE_DAYS} days.
          Requests from your site&rsquo;s own form show up here by themselves, and you get an email. If someone asks another way, write it down below the day it comes, after
          you checked that it is really them. <Link href="/admin/help">Help</Link> has the steps.
        </p>
        </div>
      </div>

      <section className={ui.section} aria-labelledby="pr-new">
        <h2 id="pr-new" className={ui.sectionTitle}>Write down a request</h2>
        <NewRequestForm />
      </section>

      <section className={ui.section} aria-labelledby="pr-open">
      <h2 id="pr-open" className={ui.sectionTitle}>To answer ({open.length})</h2>
      {open.length === 0 ? (
        <p className={ui.help}>Nobody is waiting.</p>
      ) : (
        <Choices as="ul" noun="open requests" labels={open.map(r => r.email)} className={listStyles.list}>
          {open.map((r) => {
            return (
              <li key={r.id} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-box, 10px)', padding: 14 }}>
                <div>
                  <strong>{PRIVACY_REQUEST_SAID[r.requestType]}</strong> &middot; {r.email}{r.source === 'web' ? ' \u00b7 from your site, email confirmed' : ''}
                </div>
                <div>
                  {dueLabel(r.receivedAt)}
                </div>
                {r.details && <p style={{ whiteSpace: 'pre-wrap' }}>{r.details}</p>}
                {r.requestType === 'delete' && <DeleteDataButton id={r.id} email={r.email} />}
                <DoneButton id={r.id} />
              </li>
            );
          })}
        </Choices>
      )}

      </section>

      <section className={ui.section} aria-labelledby="pr-done">
      <h2 id="pr-done" className={ui.sectionTitle}>Answered ({done.length})</h2>
      {done.length === 0 ? (
        <p className={ui.help}>None yet.</p>
      ) : (
        <Choices as="ul" noun="completed requests" labels={done.map(r => r.email)} className={listStyles.list}>
          {done.map((r) => (
            <li key={r.id} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-box, 10px)', padding: 14 }}>
              {PRIVACY_REQUEST_SAID[r.requestType]} &middot; {r.email}{r.source === 'web' ? ' (from your site)' : ''} &mdash; received {r.receivedAt}, done {r.completedAt}
              {r.completedNote && <p style={{ whiteSpace: 'pre-wrap' }}>{r.completedNote}</p>}
            </li>
          ))}
        </Choices>
      )}
      </section>
    </div>
  );
}
