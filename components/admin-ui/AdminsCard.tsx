'use client';

import { useState, type FormEvent } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export interface AdminsData {
  admins: { id: number; email: string }[];
  invites: { email: string; expiresAt: number }[];
  you: number;
}

/**
 * Admin → Settings → Admins (lib/admin-invites.ts): who can run this site, invite someone by email (they choose their
 * own password from a one-time link), and remove an admin (never yourself, never the last one).
 */
export default function AdminsCard({ initial }: { initial: AdminsData }) {
  // The first list comes from the server (app/(admin)/admin/settings); after a change it's read again.
  const [data, setData] = useState<AdminsData>(initial);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function load() {
    const r = await fetch('/api/admin/admins', { cache: 'no-store' }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { success?: boolean; data?: AdminsData } | null) : null;
    if (j?.success && j.data) setData(j.data);
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r = await fetch('/api/admin/admins', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { success?: boolean; error?: string } | null) : null;
    if (j?.success) {
      setMsg({ tone: 'ok', text: `Invite sent to ${email.trim()}. The link works once, for 24 hours.` });
      setEmail('');
      await load();
    } else setMsg({ tone: 'error', text: j?.error || 'The invite didn’t go. Try again.' });
    setBusy(false);
  }

  async function cancel(who: string) {
    setBusy(true);
    setMsg(null);
    const r = await fetch('/api/admin/admins/invites', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { success?: boolean; error?: string } | null) : null;
    setMsg(j?.success ? { tone: 'ok', text: `The invite to ${who} is cancelled; its link no longer works.` } : { tone: 'error', text: j?.error || 'That didn’t work. Try again.' });
    await load();
    setBusy(false);
  }

  async function remove(id: number, who: string) {
    if (!window.confirm(`Remove ${who} as an admin? They’re signed out on their next step, and invites they sent stop working.`)) return;
    setBusy(true);
    setMsg(null);
    const r = await fetch(`/api/admin/admins/${id}`, { method: 'DELETE' }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { success?: boolean; error?: string } | null) : null;
    setMsg(j?.success ? { tone: 'ok', text: `${who} is no longer an admin.` } : { tone: 'error', text: j?.error || 'That didn’t work. Try again.' });
    await load();
    setBusy(false);
  }

  return (
    <form onSubmit={invite} noValidate>
      <section className={ui.section} aria-labelledby="admins-title">
        <h2 id="admins-title" className={ui.sectionTitle}>Admins</h2>
        <p className={ui.sectionHelp}>Everyone who can run this site. An invited admin chooses their own password from the link in their email.</p>
        <ul data-part="admins" style={{ listStyle: 'none', padding: 0, margin: '0 0 16px' }}>
            {data.admins.map((a) => (
              <li key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '6px 0' }}>
                <span>
                  {a.email}
                  {a.id === data.you ? ' (you)' : ''}
                </span>
                {a.id !== data.you && data.admins.length > 1 && (
                  <button type="button" className={ui.danger} disabled={busy} onClick={() => remove(a.id, a.email)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
            {data.invites.map((i) => (
              <li key={`i-${i.email}`} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', color: 'var(--text-muted)' }}>
                <span>{i.email} · invited, waiting</span>
                <button type="button" className={ui.secondary} disabled={busy} onClick={() => cancel(i.email)}>
                  Cancel invite
                </button>
              </li>
            ))}
        </ul>
        <div className={ui.field}>
          <label htmlFor="admin-invite" className={ui.label}>Invite an admin by email</label>
          <input id="admin-invite" className={ui.input} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} placeholder="name@example.com" />
        </div>
        {msg && (
          <p className={ui.saveStatus} data-tone={msg.tone} role="status">
            {msg.text}
          </p>
        )}
        <div>
          <button type="submit" className={ui.secondary} disabled={busy || !email.trim()}>
            Send invite
          </button>
        </div>
      </section>
    </form>
  );
}
