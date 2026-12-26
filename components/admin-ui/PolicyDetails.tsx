'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PolicyDetails.module.css';

export interface DetailField {
  key: 'businessName' | 'supportEmail' | 'mailingAddress' | 'damageReportDays' | 'pickupHoldDays' | 'inStockShipDays';
  label: string;
  /** What this site's files say; used when the field is empty. */
  standard: string;
  /** What the owner saved ('' if nothing). */
  value: string;
  kind: 'text' | 'email' | 'days';
  /** Says who the policies speak for: changing it asks first. */
  identity?: boolean;
}

/** Admin → Policies → Your details: the business name, support email, mailing address and day counts the policies print. */
export default function PolicyDetails({ fields, locked }: { fields: DetailField[]; locked: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.value])) as Record<string, string>);
  const [saved, setSaved] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.value])) as Record<string, string>);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [bad, setBad] = useState('');

  if (locked) {
    return (
      <>
        <p className={ui.help}>Left Hand Dev chose your policy wording and details, so they can’t be changed here. Ask them if you want a change.</p>
        <dl>
          {fields.map((f) => (
            <div key={f.key} className={styles.row}>
              <dt className={styles.term}>{f.label}</dt>
              <dd className={styles.def}>{f.standard && !f.standard.startsWith('[') ? f.standard : 'Not set'}</dd>
            </div>
          ))}
        </dl>
      </>
    );
  }

  const changedIdentity = fields.some((f) => f.identity && (values[f.key] ?? '').trim() !== (saved[f.key] ?? '').trim());
  const dirty = fields.some((f) => (values[f.key] ?? '').trim() !== (saved[f.key] ?? '').trim());

  async function save(confirm: boolean) {
    setBusy(true);
    setError('');
    setBad('');
    setDone(false);
    const res = await fetch('/api/admin/policies/details', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...values, ...(confirm ? { confirm: true } : {}) }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; field?: string; confirm?: boolean } | undefined;
    setBusy(false);
    if (!res || !json) return setError('That did not work. Check your connection and try again.');
    if (res.status === 409 && json.confirm) return setAsking(true);
    if (!res.ok || !json.success) {
      setAsking(false);
      setBad(json.field ?? '');
      return setError(json.error || 'That did not work. Try again.');
    }
    setAsking(false);
    setSaved({ ...values });
    setDone(true);
    router.refresh();
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (changedIdentity) setAsking(true);
    else void save(false);
  }

  return (
    <form onSubmit={submit} className={styles.form} noValidate>
      {fields.map((f) => (
        <div key={f.key} className={ui.field}>
          <label htmlFor={`pd-${f.key}`} className={ui.label}>{f.label}</label>
          <input
            id={`pd-${f.key}`}
            className={ui.input}
            name={f.key}
            type={f.kind === 'email' ? 'email' : 'text'}
            inputMode={f.kind === 'days' ? 'numeric' : f.kind === 'email' ? 'email' : undefined}
            autoComplete="off"
            spellCheck={false}
            value={values[f.key] ?? ''}
            placeholder={f.standard && !f.standard.startsWith('[') ? f.standard : f.kind === 'text' ? 'Not set' : ''}
            maxLength={f.key === 'mailingAddress' ? 200 : f.key === 'businessName' ? 80 : f.kind === 'email' ? 120 : 3}
            aria-invalid={bad === f.key || undefined}
            aria-describedby={`pd-${f.key}-help`}
            onChange={(e) => {
              setValues({ ...values, [f.key]: e.target.value });
              setDone(false);
              setAsking(false);
            }}
          />
          <p id={`pd-${f.key}-help`} className={ui.help}>
            {f.kind === 'days' ? 'A whole number from 1 to 60. ' : ''}
            {f.standard && !f.standard.startsWith('[') ? `Leave it empty to use the standard one (${f.standard}).` : 'Leave it empty to show none.'}
            {f.key === 'supportEmail' ? ' This is what your pages and emails print and tell people to write to. It does not change where your contact form delivers messages.' : ''}
          </p>
        </div>
      ))}
      {asking && (
        <p className={ui.help} role="alert" style={{ borderLeft: '3px solid var(--border-strong)', paddingLeft: 10 }}>
          Changing the business name or support email changes what your policies and every email footer say about who you are, and who people are told to write to. Is that what you want?
        </p>
      )}
      <div className={styles.actions}>
        {asking ? (
          <>
            <button type="button" className={ui.primary} disabled={busy} onClick={() => void save(true)}>{busy ? 'Saving…' : 'Yes, save these details'}</button>
            <button type="button" className={ui.ghost} onClick={() => setAsking(false)}>Not yet</button>
          </>
        ) : (
          <button type="submit" className={ui.primary} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save details'}</button>
        )}
        <span role="status" className={styles.status}>{done ? '✓ Saved. Your pages and emails use these now.' : ''}</span>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  );
}
