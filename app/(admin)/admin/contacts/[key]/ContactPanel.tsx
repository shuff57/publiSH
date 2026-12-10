'use client';

// A person's status and private notes in Admin → Contacts. Opening the page marks their messages read.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CONTACT_STATUSES, NOTE_MAX, STATUS_LABEL, type ContactStatus, type Note } from '@/lib/contacts';
import ui from '../../admin-ui.module.css';
import styles from '../contacts.module.css';

type Msg = { tone: 'ok' | 'error'; text: string } | null;

async function call(url: string, method: string, body?: object): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
  return { ok: res.ok && !!json.success, error: json.error };
}

const when = (at: string) => {
  const d = new Date(at.includes('T') ? at : at.replace(' ', 'T') + 'Z');
  return Number.isFinite(d.getTime()) ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : at;
};

export default function ContactPanel({ email, status, statusSet, notes, unread, newsletter = false, reviewLink = false }: { email: string; status: ContactStatus; statusSet: boolean; notes: Note[]; unread: number; newsletter?: boolean; reviewLink?: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState(status);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  useEffect(() => {
    if (unread > 0) call('/api/admin/contacts/read', 'POST', { email }).then((r) => r.ok && router.refresh());
  }, [email, unread, router]);

  async function changeStatus(next: ContactStatus) {
    setCurrent(next);
    setMsg(null);
    const r = await call('/api/admin/contacts', 'PUT', { email, status: next });
    if (r.ok) {
      setMsg({ tone: 'ok', text: `Status set to ${STATUS_LABEL[next]}.` });
      router.refresh();
    } else {
      setCurrent(status);
      setMsg({ tone: 'error', text: r.error || 'Could not save the status.' });
    }
  }

  async function addNote() {
    setBusy(true);
    setMsg(null);
    const r = await call('/api/admin/contacts/notes', 'POST', { email, body: draft });
    setBusy(false);
    if (r.ok) {
      setDraft('');
      setMsg({ tone: 'ok', text: 'Note saved.' });
      router.refresh();
    } else setMsg({ tone: 'error', text: r.error || 'Could not save the note.' });
  }

  async function leaveList() {
    if (!window.confirm(`Take ${email} off the email list? They can sign up again on the site.`)) return;
    setMsg(null);
    const r = await call('/api/admin/contacts/newsletter', 'DELETE', { email });
    if (r.ok) {
      setMsg({ tone: 'ok', text: 'Taken off the email list.' });
      router.refresh();
    } else setMsg({ tone: 'error', text: r.error || 'Could not change the email list.' });
  }

  async function askReview() {
    if (!window.confirm(`Email ${email} a link to review you on Google? Everyone gets the same email, and they can only be sent one a month.`)) return;
    setMsg(null);
    const r = await call('/api/admin/contacts/review-link', 'POST', { email });
    if (r.ok) {
      setMsg({ tone: 'ok', text: 'Review link sent.' });
      router.refresh();
    } else setMsg({ tone: 'error', text: r.error || 'Could not send the review link.' });
  }

  async function removeNote(id: number) {
    if (!window.confirm('Delete this note?')) return;
    setMsg(null);
    const r = await call(`/api/admin/contacts/notes/${id}`, 'DELETE');
    if (r.ok) router.refresh();
    else setMsg({ tone: 'error', text: r.error || 'Could not delete the note.' });
  }

  return (
    <section className={styles.panel} aria-labelledby="notes-title">
      <div className={ui.field}>
        <label htmlFor="contact-status" className={ui.label}>Status</label>
        <select id="contact-status" className={ui.select} value={current} onChange={(e) => changeStatus(e.target.value as ContactStatus)}>
          {CONTACT_STATUSES.map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
        {!statusSet && <p className={ui.help}>Worked out from their orders until you pick one.</p>}
      </div>

      {newsletter && (
        <div className={ui.field}>
          <p className={ui.help}>On the email list. Take them off when they ask, or when emails to them bounce.</p>
          <div>
            <button type="button" className={ui.secondary} onClick={leaveList}>
              Take off the email list
            </button>
          </div>
        </div>
      )}

      <div className={ui.field}>
        <p className={ui.help}>
          {reviewLink ? (
            'Ask for a review on Google: one email with your review link, the same one everybody gets. Ask everyone the same way, not only happy customers.'
          ) : (
            <>Add your Google review link on <Link href="/admin/reviews">Reviews</Link> to ask people for a review on Google.</>
          )}
        </p>
        <div>
          <button type="button" className={ui.secondary} onClick={askReview} disabled={!reviewLink}>
            Send a review link
          </button>
        </div>
      </div>

      <h2 id="notes-title" className={styles.panelTitle}>Notes</h2>
      <p className={ui.help}>Only you see these. They&rsquo;re deleted if this person asks us to delete their data.</p>
      <div className={ui.field}>
        <label htmlFor="contact-note" className="sr-only">New note</label>
        <textarea id="contact-note" className={ui.textarea} rows={3} maxLength={NOTE_MAX} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Called about a repair, wants it by June…" />
        <div>
          <button type="button" className={ui.primary} disabled={busy || !draft.trim()} onClick={addNote}>
            {busy ? 'Saving…' : 'Add note'}
          </button>
        </div>
      </div>
      {msg && <p className={styles.msg} data-tone={msg.tone} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
      {notes.length > 0 && (
        <ul className={styles.notes}>
          {notes.map((n) => (
            <li key={n.id} className={styles.note}>
              <p>{n.body}</p>
              <span className={styles.noteMeta}>
                <time>{when(n.createdAt)}</time>
                <button type="button" className={ui.ghost} onClick={() => removeNote(n.id)} aria-label={`Delete note from ${when(n.createdAt)}`}>
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
