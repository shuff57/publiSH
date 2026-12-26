'use client';
import Choices from '@/components/admin-ui/Choices';
import Tasks from '@/components/admin-ui/Tasks';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Trash } from '@phosphor-icons/react';
import type { DiscountKind } from '@/lib/checkout/discount';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './Discounts.module.css';

/** One code as the list shows it (dates already written out on the site's clock). */
export interface DiscountView {
  id: number;
  code: string;
  what: string;
  limits: string[];
  uses: number;
  maxUses: number | null;
  active: boolean;
  /** Ended, or used up: still listed, but it no longer works. */
  over: string | null;
  note: string;
}

/** The owner's codes: share link, on/off, delete when unused. */
export function DiscountList({ codes }: { codes: DiscountView[] }) {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<number | null>(null);

  async function call(id: number, method: 'PATCH' | 'DELETE', body?: unknown) {
    const res = await fetch(`/api/admin/discounts/${id}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setConfirm(null);
    if (!res.ok || !json.success) return setStatus(json.error || 'That did not work. Try again.');
    setStatus(method === 'DELETE' ? 'Code deleted.' : (body as { active: boolean }).active ? 'Code switched on.' : 'Code switched off.');
    router.refresh();
  }

  async function copy(code: string) {
    const link = `${window.location.origin}/?code=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(link);
      setStatus(`Link copied: ${link}`);
    } catch {
      setStatus(`Copy this link: ${link}`);
    }
  }

  if (!codes.length) return <p className={ui.help}>No codes yet. Make the first one below.</p>;
  return (
    <>
      <p className={styles.status} aria-live="polite">
        {status}
      </p>
      <Choices as="ul" noun="codes" className={styles.list} labels={codes.map((c) => c.code)}>
        {codes.map((c) => (
          <li key={c.id} className={styles.item} data-off={!c.active || !!c.over || undefined}>
            <div className={styles.main}>
              <span className={styles.code} translate="no">
                {c.code}
              </span>
              <span className={styles.what}>{c.what}</span>
              {!c.active ? (
                <span className={`${ui.badge} ${ui.badgeHidden}`}>Off</span>
              ) : c.over ? (
                <span className={`${ui.badge} ${ui.badgeHidden}`}>{c.over}</span>
              ) : null}
            </div>
            <p className={styles.meta}>
              {c.maxUses !== null ? `${c.uses} of ${c.maxUses} used` : `${c.uses} use${c.uses === 1 ? '' : 's'}`}
              {c.limits.length > 0 && <> · {c.limits.join(' · ')}</>}
            </p>
            {c.note && <p className={styles.meta}>{c.note}</p>}
            <div className={styles.actions}>
              <button type="button" className={ui.secondary} onClick={() => copy(c.code)}>
                <Copy size={16} aria-hidden="true" /> Copy share link
              </button>
              <button type="button" className={ui.ghost} onClick={() => call(c.id, 'PATCH', { active: !c.active })}>
                {c.active ? 'Switch off' : 'Switch on'}
              </button>
              {c.uses === 0 &&
                (confirm === c.id ? (
                  <>
                    <button type="button" className={ui.danger} onClick={() => call(c.id, 'DELETE')}>
                      Delete {c.code} for good
                    </button>
                    <button type="button" className={ui.ghost} onClick={() => setConfirm(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button type="button" className={ui.ghost} onClick={() => setConfirm(c.id)} aria-label={`Delete ${c.code}`}>
                    <Trash size={16} aria-hidden="true" /> Delete
                  </button>
                ))}
            </div>
          </li>
        ))}
      </Choices>
    </>
  );
}

const KINDS: { kind: DiscountKind; label: string; hint: string }[] = [
  { kind: 'percent', label: 'Percent off', hint: 'Off the pieces' },
  { kind: 'amount', label: 'Amount off', hint: 'Off the pieces' },
  { kind: 'shipping', label: 'Free shipping', hint: 'Shipping is $0' },
];

/** A new code. */
export function DiscountForm() {
  const router = useRouter();
  const [f, setF] = useState({
    code: '',
    kind: 'percent' as DiscountKind,
    value: '',
    startDay: '',
    endDay: '',
    maxUses: '',
    oncePerCustomer: false,
    minOrder: '',
    note: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/admin/discounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }).catch(
      () => null
    );
    if (!res) {
      setBusy(false);
      setError('Could not connect. Try saving again.');
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (!res.ok || !json.success) return setError(json.error || 'The code could not be saved. Try again.');
    setF({ code: '', kind: 'percent', value: '', startDay: '', endDay: '', maxUses: '', oncePerCustomer: false, minOrder: '', note: '' });
    router.refresh();
  }

  return (
    <form className={ui.form} onSubmit={save} onChange={() => setError('')}>
      <Tasks label="Discount" names={['Code', 'Limits', 'Notes']}>
        <>
          <div className={ui.field}>
            <label htmlFor="dc-code" className={ui.label}>
              Code
            </label>
            <input
              id="dc-code"
              name="code"
              className={ui.input}
              value={f.code}
              maxLength={30}
              required
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="characters"
              placeholder="SPRING15"
              onChange={(e) => set('code', e.target.value.toUpperCase())}
            />
            <p className={ui.help}>What buyers type at checkout: 3 to 30 letters, numbers, - or _. Upper and lower case are the same.</p>
          </div>
          <div className={ui.field}>
            <span className={ui.label} id="dc-kind">
              What it does
            </span>
            <div className={ui.segmented} role="radiogroup" aria-labelledby="dc-kind">
              {KINDS.map((k) => (
                <label key={k.kind} className={ui.segment}>
                  <input type="radio" name="kind" checked={f.kind === k.kind} onChange={() => set('kind', k.kind)} />
                  <span>
                    {k.label}
                    <small>{k.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </div>
          {f.kind !== 'shipping' && (
            <div className={ui.field}>
              <label htmlFor="dc-value" className={ui.label}>
                {f.kind === 'percent' ? 'Percent off' : 'Dollars off'}
              </label>
              <div className={f.kind === 'amount' ? ui.money : undefined}>
                <input
                  id="dc-value"
                  name="value"
                  className={ui.input}
                  inputMode={f.kind === 'percent' ? 'numeric' : 'decimal'}
                  required
                  value={f.value}
                  placeholder={f.kind === 'percent' ? '15' : '10'}
                  autoComplete="off"
                  onChange={(e) => set('value', e.target.value)}
                />
              </div>
              <p className={ui.help}>
                {f.kind === 'percent' ? 'A whole number from 1 to 100.' : 'Never more than the pieces cost; shipping and tax are not discounted.'}
              </p>
            </div>
          )}
        </>
        <fieldset className={styles.limits}>
          <legend className={ui.label}>Limits (all optional)</legend>
          <div className={ui.two}>
            <div className={ui.field}>
              <label htmlFor="dc-start" className={ui.label}>
                First day
              </label>
              <input id="dc-start" name="startDay" type="date" className={ui.input} value={f.startDay} onChange={(e) => set('startDay', e.target.value)} />
            </div>
            <div className={ui.field}>
              <label htmlFor="dc-end" className={ui.label}>
                Last day
              </label>
              <input
                id="dc-end"
                name="endDay"
                type="date"
                className={ui.input}
                value={f.endDay}
                min={f.startDay || undefined}
                onChange={(e) => set('endDay', e.target.value)}
              />
            </div>
          </div>
          <div className={ui.two}>
            <div className={ui.field}>
              <label htmlFor="dc-uses" className={ui.label}>
                Total uses
              </label>
              <input
                id="dc-uses"
                name="maxUses"
                type="number"
                min={1}
                className={ui.input}
                value={f.maxUses}
                placeholder="No limit"
                onChange={(e) => set('maxUses', e.target.value)}
              />
            </div>
            <div className={ui.field}>
              <label htmlFor="dc-min" className={ui.label}>
                Minimum order (pieces)
              </label>
              <div className={ui.money}>
                <input
                  id="dc-min"
                  name="minOrder"
                  className={ui.input}
                  inputMode="decimal"
                  value={f.minOrder}
                  placeholder="None"
                  autoComplete="off"
                  onChange={(e) => set('minOrder', e.target.value)}
                />
              </div>
            </div>
          </div>
          <label className={styles.check}>
            <input type="checkbox" checked={f.oncePerCustomer} onChange={(e) => set('oncePerCustomer', e.target.checked)} />
            <span>Once per customer (one paid order per email address)</span>
          </label>
          <p className={ui.help}>
            The last day counts in full. Uses are counted when an order is paid; a refund does not give the use back. Two buyers paying at the very same
            moment can both get the last use.
          </p>
        </fieldset>
        <div className={ui.field}>
          <label htmlFor="dc-note" className={ui.label}>
            Note for yourself
          </label>
          <input
            id="dc-note"
            name="note"
            className={ui.input}
            maxLength={200}
            value={f.note}
            autoComplete="off"
            placeholder="Spring newsletter"
            onChange={(e) => set('note', e.target.value)}
          />
        </div>
      </Tasks>
      {error && (
        <p className={ui.help} role="alert" style={{ color: 'var(--form-error-text)' }}>
          {error}
        </p>
      )}
      <div>
        <button type="submit" className={ui.primary} disabled={busy}>
          {busy ? 'Saving…' : 'Make the code'}
        </button>
      </div>
    </form>
  );
}
