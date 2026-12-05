'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TaxSettings } from '@/lib/tax';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './TaxCard.module.css';

/** Admin → Settings: sales tax through Stripe Tax, and the address pickup orders are taxed at. */
export default function TaxCard({ tax }: { tax: TaxSettings }) {
  const router = useRouter();
  const [line1, setLine1] = useState(tax.pickupAddress.line1);
  const [city, setCity] = useState(tax.pickupAddress.city);
  const [state, setState] = useState(tax.pickupAddress.state || 'CA');
  const [zip, setZip] = useState(tax.pickupAddress.postal_code);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);

  async function save(enabled: boolean) {
    if (enabled !== tax.enabled) {
      const q = enabled
        ? 'Start collecting sales tax? It is added at checkout from now on, and Stripe charges 0.5% of each taxed order.'
        : 'Stop collecting sales tax? Checkout will no longer add it.';
      if (!window.confirm(q)) return;
    }
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/admin/tax', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, pickupAddress: { line1, city, state, postal_code: zip } }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) {
      setMsg({ tone: 'ok', text: enabled ? 'Sales tax is on.' : 'Saved.' });
      router.refresh();
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  return (
    <section className={ui.section} aria-labelledby="tx-title">
      <h2 id="tx-title" className={ui.sectionTitle}>Sales tax</h2>
      <p className={ui.sectionHelp}>
        {tax.enabled
          ? 'On. Stripe Tax works out the tax from each buyer’s address; it shows at checkout, in the receipt and on the order.'
          : 'Off. When your seller’s permit is ready, set up Stripe Tax in your Stripe account (business address, and a California registration), then turn this on.'}
      </p>
      <div className={ui.field}>
        <span className={ui.label}>Pickup address <span className={ui.optional}>for tax only, never shown</span></span>
        <input className={ui.input} aria-label="Pickup street address" autoComplete="off" value={line1} onChange={(e) => setLine1(e.target.value)} placeholder="Street address" maxLength={200} />
        <div className={styles.cityRow}>
          <input className={ui.input} aria-label="Pickup city" autoComplete="off" value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" maxLength={100} />
          <input className={ui.input} aria-label="Pickup state" autoComplete="off" value={state} onChange={(e) => setState(e.target.value.toUpperCase())} placeholder="CA" maxLength={2} />
          <input className={ui.input} aria-label="Pickup ZIP code" autoComplete="off" inputMode="numeric" value={zip} onChange={(e) => setZip(e.target.value)} placeholder="ZIP" maxLength={10} />
        </div>
        <p className={ui.help}>Pickup orders are taxed at this address. Shipped orders are taxed at the delivery address.</p>
      </div>
      <div className={styles.actions}>
        {tax.enabled ? (
          <>
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => save(true)}>Save address</button>
            <button type="button" className={ui.danger} disabled={busy} onClick={() => save(false)}>Turn off</button>
          </>
        ) : (
          <>
            <button type="button" className={ui.primary} disabled={busy} onClick={() => save(true)}>Turn on sales tax</button>
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => save(false)}>Save address</button>
          </>
        )}
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
      </div>
    </section>
  );
}
