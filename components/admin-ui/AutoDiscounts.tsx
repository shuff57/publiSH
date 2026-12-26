'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash } from '@phosphor-icons/react';
import type { AutoKind } from '@/lib/checkout/auto-discount';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './Discounts.module.css';

/** One automatic discount as the list shows it (dates written out on the site's clock). */
export interface AutoView {
  id: number;
  label: string;
  limits: string[];
  uses: number;
  maxUses: number | null;
  active: boolean;
  /** Ended, used up or not started: still listed, but it doesn't apply now. */
  over: string | null;
  note: string;
}

/** The shop's automatic discounts (lib/auto-discounts.ts): on/off, delete (or switch off, once used). */
export function AutoDiscountList({ rules }: { rules: AutoView[] }) {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<number | null>(null);

  async function call(id: number, method: 'PATCH' | 'DELETE', body?: unknown) {
    const res = await fetch(`/api/admin/auto-discounts/${id}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { result?: string } };
    setConfirm(null);
    if (!res.ok || !json.success) return setStatus(json.error || 'That did not work. Try again.');
    setStatus(method === 'DELETE' ? (json.data?.result === 'switched_off' ? 'Orders used it, so it is switched off and kept.' : 'Deleted.') : (body as { active: boolean }).active ? 'Switched on.' : 'Switched off.');
    router.refresh();
  }

  if (!rules.length) return <p className={ui.help}>None yet. Make one below: it applies at checkout without a code.</p>;
  return (
    <>
      <p className={styles.status} aria-live="polite">{status}</p>
      <ul className={styles.list}>
        {rules.map((r) => (
          <li key={r.id} className={styles.item} data-off={!r.active || !!r.over || undefined}>
            <div className={styles.main}>
              <span className={styles.what}>{r.label}</span>
              {!r.active ? <span className={`${ui.badge} ${ui.badgeHidden}`}>Off</span> : r.over ? <span className={`${ui.badge} ${ui.badgeHidden}`}>{r.over}</span> : <span className={`${ui.badge} ${ui.badgeCurrent}`}>On</span>}
            </div>
            <p className={styles.meta}>
              {r.maxUses !== null ? `${r.uses} of ${r.maxUses} used` : `${r.uses} use${r.uses === 1 ? '' : 's'}`}
              {r.limits.length > 0 && <> · {r.limits.join(' · ')}</>}
            </p>
            {r.note && <p className={styles.meta}>{r.note}</p>}
            <div className={styles.actions}>
              <button type="button" className={ui.secondary} onClick={() => call(r.id, 'PATCH', { active: !r.active })}>
                {r.active ? 'Switch off' : 'Switch on'}
              </button>
              {confirm === r.id ? (
                <>
                  <button type="button" className={ui.danger} onClick={() => call(r.id, 'DELETE')}>{r.uses ? 'Switch off and keep' : 'Delete for good'}</button>
                  <button type="button" className={ui.ghost} onClick={() => setConfirm(null)}>Keep</button>
                </>
              ) : (
                <button type="button" className={ui.ghost} onClick={() => setConfirm(r.id)} aria-label={`Delete ${r.label}`}>
                  <Trash size={16} aria-hidden="true" /> Delete
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const KINDS: { kind: AutoKind; label: string; hint: string }[] = [
  { kind: 'spend_percent', label: 'Percent off', hint: 'Over a spend' },
  { kind: 'spend_amount', label: 'Amount off', hint: 'Over a spend' },
  { kind: 'buy_get', label: 'Buy some, get 1 free', hint: 'The cheapest are free' },
  { kind: 'first_order', label: 'First order', hint: 'Back after paying' },
];

const EMPTY = { kind: 'spend_percent' as AutoKind, value: '', minOrder: '', buyQty: '2', menuId: '', startDay: '', endDay: '', maxUses: '', note: '' };

/** A new automatic discount. */
export function AutoDiscountForm({ menus }: { menus: { id: number; title: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/admin/auto-discounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (!res.ok || !json.success) return setError(json.error || 'It could not be saved. Try again.');
    setF(EMPTY);
    router.refresh();
  }

  return (
    <form className={ui.form} onSubmit={save}>
      <div className={ui.field}>
        <span className={ui.label} id="ad-kind">What it does</span>
        <div className={ui.segmented} role="radiogroup" aria-labelledby="ad-kind">
          {KINDS.map((k) => (
            <label key={k.kind} className={ui.segment}>
              <input type="radio" name="ad-kind" checked={f.kind === k.kind} onChange={() => set('kind', k.kind)} />
              <span>{k.label}<small>{k.hint}</small></span>
            </label>
          ))}
        </div>
      </div>
      {f.kind === 'buy_get' ? (
        <div className={ui.two}>
          <div className={ui.field}>
            <label htmlFor="ad-buy" className={ui.label}>Buy</label>
            <input id="ad-buy" type="number" min={1} max={9} required className={ui.input} value={f.buyQty} onChange={(e) => set('buyQty', e.target.value)} />
            <p className={ui.help}>For every {f.buyQty || 'N'} pieces bought, one more is free: the cheapest piece(s) in the cart are free.</p>
          </div>
          <div className={ui.field}>
            <label htmlFor="ad-menu" className={ui.label}>On</label>
            <select id="ad-menu" className={ui.input} value={f.menuId} onChange={(e) => set('menuId', e.target.value)}>
              <option value="">All pieces</option>
              {menus.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <div className={ui.field}>
          <label htmlFor="ad-value" className={ui.label}>{f.kind === 'spend_percent' ? 'Percent off' : f.kind === 'first_order' ? 'Percent back' : 'Dollars off'}</label>
          <div className={f.kind === 'spend_amount' ? ui.money : undefined}>
            <input id="ad-value" className={ui.input} inputMode={f.kind === 'spend_amount' ? 'decimal' : 'numeric'} required value={f.value} placeholder={f.kind === 'spend_amount' ? '5' : '10'} autoComplete="off" onChange={(e) => set('value', e.target.value)} />
          </div>
          <p className={ui.help}>
            {f.kind === 'spend_percent'
              ? 'A whole number from 1 to 90. Off the pieces; shipping and tax are not discounted.'
              : f.kind === 'first_order'
                ? 'A whole number from 1 to 90. For a buyer’s first paid order (one person is one mailbox, so Gmail’s dots and +tags count as the same address; any order ever paid counts, refunded ones too): the order is charged as usual and this percent of the pieces, less any discount it already got, goes back right after paying with its sales tax, to the buyer’s card (and a gift card’s share back onto the gift card). Never decided before paying, so no one can find out before paying who has bought before.'
                : 'Off the pieces; it needs a minimum order above it.'}
          </p>
        </div>
      )}
      <fieldset className={styles.limits}>
        <legend className={ui.label}>Limits</legend>
        <div className={ui.two}>
          <div className={ui.field}>
            <label htmlFor="ad-min" className={ui.label}>Minimum order (pieces){f.kind === 'spend_amount' ? '' : ', optional'}</label>
            <div className={ui.money}>
              <input id="ad-min" className={ui.input} inputMode="decimal" value={f.minOrder} placeholder="None" autoComplete="off" required={f.kind === 'spend_amount'} onChange={(e) => set('minOrder', e.target.value)} />
            </div>
          </div>
          <div className={ui.field}>
            <label htmlFor="ad-uses" className={ui.label}>Total uses, optional</label>
            <input id="ad-uses" type="number" min={1} className={ui.input} value={f.maxUses} placeholder="No limit" onChange={(e) => set('maxUses', e.target.value)} />
          </div>
        </div>
        <div className={ui.two}>
          <div className={ui.field}>
            <label htmlFor="ad-start" className={ui.label}>First day, optional</label>
            <input id="ad-start" type="date" className={ui.input} value={f.startDay} onChange={(e) => set('startDay', e.target.value)} />
          </div>
          <div className={ui.field}>
            <label htmlFor="ad-end" className={ui.label}>Last day, optional</label>
            <input id="ad-end" type="date" className={ui.input} value={f.endDay} min={f.startDay || undefined} onChange={(e) => set('endDay', e.target.value)} />
          </div>
        </div>
        <p className={ui.help}>
          Only one discount applies to an order: this, another automatic one, or a code the buyer types, whichever leaves them paying least. One of each kind can be
          on at a time. Private listings are left out. Uses are counted when an order is paid; a refund does not give the use back.
        </p>
      </fieldset>
      <div className={ui.field}>
        <label htmlFor="ad-note" className={ui.label}>Note for yourself</label>
        <input id="ad-note" className={ui.input} maxLength={200} value={f.note} autoComplete="off" placeholder="Holiday weekend" onChange={(e) => set('note', e.target.value)} />
      </div>
      {error && <p className={ui.help} role="alert" style={{ color: 'var(--form-error-text)' }}>{error}</p>}
      <div>
        <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Saving…' : 'Make it and switch it on'}</button>
      </div>
    </form>
  );
}
