'use client';

// Admin → Gift cards: a promotional card, given free (app/api/admin/gift-cards POST). It expires on the day chosen, and
// says so in capitals on its front (California Civil Code 1749.5(e)(1)); it is never cashed out or topped up.
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '../admin-ui.module.css';
import styles from '../contacts/contacts.module.css';

export default function PromoForm() {
  const id = useId();
  const router = useRouter();
  const [amount, setAmount] = useState('');
  const [toName, setToName] = useState('');
  const [toEmail, setToEmail] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function make(e: React.FormEvent) {
    e.preventDefault();
    const cents = Math.round(Number(amount.replace(/[$,\s]/g, '')) * 100);
    if (!window.confirm(`Give a $${(cents / 100).toFixed(2)} promotional card to ${toEmail}? It is emailed now.`)) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/admin/gift-cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cents, toName, toEmail, expiresOn }) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { message: string } } | undefined;
    setBusy(false);
    if (json?.success && json.data) {
      setMsg({ tone: 'ok', text: json.data.message });
      setAmount('');
      setToName('');
      setToEmail('');
      router.refresh();
    } else setMsg({ tone: 'error', text: json?.error || 'That didn’t work. Try again.' });
  }

  return (
    <details className={styles.autoreply}>
      <summary>Give a promotional card</summary>
      <form className={ui.section} onSubmit={make} noValidate aria-labelledby={`${id}-t`}>
        <h2 id={`${id}-t`} className={ui.sectionTitle}>Promotional card</h2>
        <p className={ui.sectionHelp}>
          Given free, for a prize, a thank-you or a promotion. It expires on the day you choose, printed on the card in capitals, and it
          can&rsquo;t be cashed out or topped up.
        </p>
        <div className={ui.two}>
          <div className={ui.field}>
            <label htmlFor={`${id}-a`} className={ui.label}>Amount in dollars</label>
            <input id={`${id}-a`} className={ui.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-x`} className={ui.label}>Last day it can be used</label>
            <input id={`${id}-x`} type="date" className={ui.input} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-n`} className={ui.label}>Their name <span className={ui.optional}>optional</span></label>
            <input id={`${id}-n`} className={ui.input} maxLength={60} value={toName} onChange={(e) => setToName(e.target.value)} />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-e`} className={ui.label}>Their email</label>
            <input id={`${id}-e`} type="email" className={ui.input} value={toEmail} onChange={(e) => setToEmail(e.target.value)} />
          </div>
        </div>
        <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Sending…' : 'Give and send'}</button>
        {msg && <p className={styles.msg} data-tone={msg.tone} role="status">{msg.text}</p>}
      </form>
    </details>
  );
}
