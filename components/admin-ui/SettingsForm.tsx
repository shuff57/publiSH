'use client';

import Tasks from './Tasks';
import SettingsGroup from './SettingsGroup';
import styles from './Settings.module.css';
import { validateSettings } from '@/lib/catalog-validate';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { menuPrice } from '@/lib/format';
import type { ShopSettings } from '@/lib/catalog-types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export default function SettingsForm({ settings, top }: { settings: ShopSettings; top?: React.ReactNode }) {
  const router = useRouter();
  const [task, setTask] = useState(0);
  const [flat, setFlat] = useState(String(settings.shippingFlat));
  const [freeOn, setFreeOn] = useState(settings.freeShippingOver !== null);
  const [freeOver, setFreeOver] = useState(String(settings.freeShippingOver ?? 100));
  const [pickup, setPickup] = useState(settings.pickupEnabled);
  const [pickupNote, setPickupNote] = useState(settings.pickupNote);
  const [pickupDetails, setPickupDetails] = useState(settings.pickupDetails);
  const [makerEmail, setMakerEmail] = useState(settings.makerEmail ?? '');
  const [salesMin, setSalesMin] = useState(String(settings.salesCountMin));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  const flatN = Number(flat);
  const freeN = Number(freeOver);
  const summary =
    flat.trim() === '' || !Number.isFinite(flatN)
      ? ''
      : flatN === 0
        ? 'Shipping is free on every order.'
        : `Shipping is ${menuPrice(flatN)} per order${freeOn && Number.isFinite(freeN) ? `, free on orders of ${menuPrice(freeN)} or more` : ''}.`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      shippingFlat: flat,
      freeShippingOver: freeOn ? freeOver : null,
      pickupEnabled: pickup,
      pickupNote,
      pickupDetails,
      makerEmail,
      salesCountMin: salesMin,
    };
    const check = validateSettings(body);
    if (!check.ok) {
      const id = check.error.startsWith('Shipping')
        ? 'st-flat'
        : check.error.startsWith('Free')
          ? 'st-free'
          : check.error.startsWith('Show sales')
            ? 'st-sales'
            : check.error.startsWith('Pickup note')
              ? 'st-note'
              : check.error.startsWith('Pickup')
                ? 'st-details'
                : 'st-maker';
      if (id === 'st-flat' || id === 'st-free') setTask(0);
      if (id === 'st-note' || id === 'st-details') setTask(1);
      setMsg({ tone: 'error', text: check.error });
      requestAnimationFrame(() => {
        const field = document.getElementById(id);
        if (id === 'st-sales') {
          const group = field?.closest('details');
          if (group) group.open = true;
        }
        field?.focus();
      });
      return;
    }
    setSaving(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!res) {
      setSaving(false);
      setMsg({ tone: 'error', text: 'Could not connect. Try saving again.' });
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setSaving(false);
    if (res.ok && json.success) {
      setMsg({ tone: 'ok', text: 'Saved.' });
      router.refresh();
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  return (
    <form className={ui.nestedForm} onSubmit={save} onChange={() => setMsg(null)} noValidate>
      {top}
      <SettingsGroup id="settings-delivery">
        <Tasks active={task} onChange={setTask} label="Delivery settings" names={['Shipping', 'Pickup']}>
          <section className={ui.section} aria-labelledby="st-ship">
            <h2 id="st-ship" className={ui.sectionTitle}>
              Shipping
            </h2>
            <div className={ui.field}>
              <label htmlFor="st-flat" className={ui.label}>
                Flat rate per order
              </label>
              <div className={ui.money}>
                <input id="st-flat" className={ui.input} inputMode="decimal" value={flat} onChange={(e) => setFlat(e.target.value)} />
              </div>
            </div>
            <label className={ui.toggle}>
              <span className={ui.toggleText}>
                Free shipping over an amount<small>Orders at or above it ship free.</small>
              </span>
              <span className={ui.switch}>
                <input type="checkbox" checked={freeOn} onChange={(e) => setFreeOn(e.target.checked)} />
                <span />
              </span>
            </label>
            {freeOn && (
              <div className={ui.field}>
                <label htmlFor="st-free" className={ui.label}>
                  Free shipping at
                </label>
                <div className={ui.money}>
                  <input id="st-free" className={ui.input} inputMode="decimal" value={freeOver} onChange={(e) => setFreeOver(e.target.value)} />
                </div>
              </div>
            )}
            {summary && <p className={ui.help}>{summary}</p>}
          </section>

          <section className={ui.section} aria-labelledby="st-pickup">
            <label className={ui.toggle}>
              <span className={ui.toggleText}>
                <span id="st-pickup" className={ui.sectionTitle}>
                  Local pickup
                </span>
                <small>Offer free pickup as a choice in the cart.</small>
              </span>
              <span className={ui.switch}>
                <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} />
                <span />
              </span>
            </label>
            {pickup && (
              <div className={ui.field}>
                <label htmlFor="st-note" className={ui.label}>
                  Note shown to buyers
                </label>
                <textarea id="st-note" className={ui.textarea} value={pickupNote} onChange={(e) => setPickupNote(e.target.value)} maxLength={300} />
                <p className={ui.help}>Shown in the cart and at checkout. Keep your address out of this one.</p>
              </div>
            )}
            {pickup && (
              <div className={ui.field}>
                <label htmlFor="st-details" className={ui.label}>
                  Private pickup details
                </label>
                <textarea
                  id="st-details"
                  className={ui.textarea}
                  value={pickupDetails}
                  onChange={(e) => setPickupDetails(e.target.value)}
                  maxLength={1000}
                  placeholder="Address, hours, where to ring"
                />
                <p className={ui.help}>Only emailed to a buyer when you mark their pickup order &ldquo;Ready for pickup&rdquo;. Never shown on the site.</p>
              </div>
            )}
          </section>
        </Tasks>
      </SettingsGroup>
      <SettingsGroup id="settings-email">
        <section className={ui.section} aria-labelledby="st-mail">
          <h2 id="st-mail" className={ui.sectionTitle}>
            Your email
          </h2>
          <div className={ui.field}>
            <label htmlFor="st-maker" className={ui.label}>
              New orders go to
            </label>
            <input
              id="st-maker"
              className={ui.input}
              type="email"
              autoComplete="email"
              value={makerEmail}
              onChange={(e) => setMakerEmail(e.target.value)}
              placeholder="you@example.com"
            />
            <p className={ui.help}>
              You get an email for every paid order. When a buyer replies to their receipt or shipping email, the reply comes here too.
            </p>
          </div>
        </section>
      </SettingsGroup>
      <details id="settings-page" className={ui.disclosure} name="sales">
        <summary>Sales counts</summary>
        <div>
          <section className={ui.section} aria-labelledby="st-proof">
            <h2 id="st-proof" className={ui.sectionTitle}>
              Sales counts
            </h2>
            <div className={ui.field}>
              <label htmlFor="st-sales" className={ui.label}>
                Show &ldquo;sold&rdquo; numbers from
              </label>
              <input
                id="st-sales"
                className={ui.input}
                inputMode="numeric"
                value={salesMin}
                onChange={(e) => setSalesMin(e.target.value)}
                style={{ maxWidth: 140 }}
              />
              <p className={ui.help}>
                A piece shows &ldquo;23 sold&rdquo;, and the home page the number of orders, only once they reach this. 0 shows them always.
              </p>
            </div>
          </section>
        </div>
      </details>

      <div className={styles.saveBar}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">
          {msg?.text}
        </span>
        <button type="submit" className={ui.primary} disabled={saving}>
          Save settings
        </button>
      </div>
    </form>
  );
}
