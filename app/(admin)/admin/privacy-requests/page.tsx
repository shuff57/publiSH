import { getD1 } from '@/lib/db';
import { loadPrivacyRequests, dueLabel, PRIVACY_RESPONSE_DAYS } from '@/lib/privacy-requests';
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
        <h1 className="admin-h1">Privacy requests</h1>
        <p role="alert" className="form-error">{loaded.error}</p>
      </div>
    );
  }
  const requests = loaded.requests;
  const open = requests.filter((r) => r.status === 'open');
  const done = requests.filter((r) => r.status === 'done');

  return (
    <div>
      <div className="admin-page-header--tight">
        <h1 className="admin-h1">Privacy requests</h1>
        <p className="admin-subtitle">
          Data requests (copy, deletion, correction). Requests from the /privacy/request form appear here by themselves once the requester clicks the emailed link (marked &ldquo;web form, email confirmed&rdquo;: the address is verified, and you also get an email). Requests that arrive by email or from the account page are logged here by you the day they arrive (verify them first, runbook section 8); the privacy page promises a response within {PRIVACY_RESPONSE_DAYS} days. How to fulfil one: docs/RUNBOOK.md.
        </p>
      </div>

      <h2 className="admin-h2">Log a request</h2>
      <NewRequestForm />

      <h2 className="admin-h2">Open ({open.length})</h2>
      {open.length === 0 ? (
        <p>No open requests.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 16 }}>
          {open.map((r) => {
            return (
              <li key={r.id} style={{ border: '1px solid var(--border, #ddd)', padding: 12 }}>
                <div>
                  <strong>#{r.id} &middot; {r.requestType}</strong> &middot; {r.email}{r.source === 'web' ? ' \u00b7 web form, email confirmed' : ''}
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
        </ul>
      )}

      <h2 className="admin-h2">Done ({done.length})</h2>
      {done.length === 0 ? (
        <p>None yet.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
          {done.map((r) => (
            <li key={r.id} style={{ border: '1px solid var(--border, #ddd)', padding: 12 }}>
              #{r.id} &middot; {r.requestType} &middot; {r.email}{r.source === 'web' ? ' (web form)' : ''} &mdash; received {r.receivedAt}, done {r.completedAt}
              {r.completedNote && <p style={{ whiteSpace: 'pre-wrap' }}>{r.completedNote}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
