'use client';

import { useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/** "Your password" on admin Settings: replaces the temporary password a new admin is given. */
export default function AdminPasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (next !== again) {
      setMsg({ tone: 'error', text: 'The two new passwords do not match.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/admin/password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current, next }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) {
      setCurrent('');
      setNext('');
      setAgain('');
      setMsg({ tone: 'ok', text: 'Password changed. Use the new one next time you sign in.' });
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not change the password.' });
    }
  }

  return (
    <form className={ui.form} onSubmit={save} noValidate style={{ paddingBottom: 0, marginTop: -64 }}>
      <section className={ui.section} aria-labelledby="pw-title">
        <h2 id="pw-title" className={ui.sectionTitle}>Your password</h2>
        <p className={ui.sectionHelp}>Got a temporary password? Replace it here.</p>
        <div className={ui.field}>
          <label htmlFor="pw-current" className={ui.label}>Current password</label>
          <input id="pw-current" className={ui.input} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} maxLength={128} />
        </div>
        <div className={`${ui.two} ${ui.stackPhone}`}>
          <div className={ui.field}>
            <label htmlFor="pw-next" className={ui.label}>New password</label>
            <input id="pw-next" className={ui.input} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} maxLength={128} />
          </div>
          <div className={ui.field}>
            <label htmlFor="pw-again" className={ui.label}>New password again</label>
            <input id="pw-again" className={ui.input} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} maxLength={128} />
          </div>
        </div>
        <p className={ui.help}>At least 10 characters.</p>
        {msg && <p className={ui.saveStatus} data-tone={msg.tone} role="status">{msg.text}</p>}
        <div>
          <button type="submit" className={ui.secondary} disabled={busy || !current || !next}>Change password</button>
        </div>
      </section>
    </form>
  );
}
