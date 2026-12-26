'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Settings on a site set up with nothing for sale: the switch for selling (lib/site-features.ts). Turning it on
 * takes an explicit yes to the price words shown here, which publiSH records before anything changes.
 */
export default function SellingCard({ on, terms, version, unavailable }: { on: boolean; terms: string[]; version: string; unavailable: string | null }) {
  const router = useRouter();
  const [selling, setSelling] = useState(on);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(next: boolean) {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/features', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ selling: next, version }) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { success?: boolean; error?: string } | null;
    setBusy(false);
    if (res?.ok && json?.success) {
      setSelling(next);
      setAgreed(false);
      setMsg({ tone: 'ok', text: next ? 'Selling is on. Add a product under Products, then add a Products part to your Home page.' : 'Selling is off. Your plan is Site again. Nothing was deleted.' });
      router.refresh();
    } else {
      setMsg({ tone: 'error', text: json?.error || 'Could not save' });
    }
  }

  return (
    <section className={ui.section} id="selling" aria-labelledby="selling-switch-title" style={{ scrollMarginTop: '5rem' }}>
      <h2 id="selling-switch-title" className={ui.sectionTitle}>Sell on your site</h2>
      {unavailable ? (
        <p className={ui.sectionHelp}>{unavailable}</p>
      ) : selling ? (
        <>
          <p className={ui.sectionHelp}>Selling is on. Switching it off takes the cart off your site, stops checkout and puts your plan back to Site.</p>
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => save(false)}>Switch selling off</button>
        </>
      ) : (
        <>
          <p className={ui.sectionHelp}>Selling adds products, a cart and orders to your site, and changes what your terms and privacy pages say.</p>
          <ul>
            {terms.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <label className={ui.toggle}>
            <span className={ui.toggleText}>I agree to the Shop plan<small>Your email address and the date are recorded.</small></span>
            <span className={ui.switch}>
              <input type="checkbox" checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.target.checked)} />
              <span />
            </span>
          </label>
          <button type="button" className={ui.primary} disabled={busy || !agreed} onClick={() => save(true)}>Switch selling on</button>
        </>
      )}
      <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
    </section>
  );
}
