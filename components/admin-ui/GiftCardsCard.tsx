'use client';

// Admin → Orders: gift cards (lib/gift-cards.ts) switched on, their amounts, an optional "other amount" range and the
// site's daily sales limit. Folded away until wanted, open while they're on.
import { useId, useState } from 'react';
import Link from 'next/link';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from '@/app/(admin)/admin/contacts/contacts.module.css';
import type { GiftSettings } from '@/lib/gift-cards';

const dollars = (c: number) => String(c / 100);
const toCents = (s: string) => Math.round(Number(s.replace(/[$,\s]/g, '')) * 100);

export default function GiftCardsCard({ initial, note }: { initial: GiftSettings; note?: string }) {
  const id = useId();
  const f = (k: string) => `${id}-${k}`;
  const [on, setOn] = useState(initial.enabled);
  const [amounts, setAmounts] = useState(initial.amounts.map(dollars).join(', '));
  const [otherOn, setOtherOn] = useState(!!initial.other);
  const [min, setMin] = useState(dollars(initial.other?.min ?? 1000));
  const [max, setMax] = useState(dollars(initial.other?.max ?? 50000));
  const [cap, setCap] = useState(dollars(initial.dailyCapCents));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const body = {
      enabled: on,
      amounts: amounts.split(',').map((s) => s.trim()).filter(Boolean).map(toCents),
      other: otherOn ? { min: toCents(min), max: toCents(max) } : null,
      dailyCapCents: toCents(cap),
    };
    const res = await fetch('/api/admin/gift-cards', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: GiftSettings } | undefined;
    setBusy(false);
    if (res?.ok && json?.success && json.data) {
      setOn(json.data.enabled);
      setAmounts(json.data.amounts.map(dollars).join(', '));
      setMsg({ tone: 'ok', text: json.data.enabled ? 'Saved. Gift cards are on.' : 'Saved. Gift cards are off.' });
    } else setMsg({ tone: 'error', text: json?.error || 'Could not save' });
  }

  return (
    <details className={styles.autoreply} open={initial.enabled || undefined}>
      <summary>Gift cards: {initial.enabled ? 'on' : 'off'}</summary>
      <form className={ui.section} onSubmit={save} noValidate aria-labelledby={f('title')}>
        <h2 id={f('title')} className={ui.sectionTitle}>Gift cards</h2>
        <p className={ui.sectionHelp}>
          Sold on your site at /gift-cards and sent by email. They never expire and carry no fees (US and California law),
          and a balance under $15 is paid out on request.
        </p>
        {note && <p className={ui.help}>{note}</p>}
        <p className={ui.help}><Link href="/admin/gift-cards">See every gift card</Link>: balances, resend, replace, cash out.</p>
        <label className={ui.toggle}>
          <span className={ui.toggleText}>
            Sell gift cards
            <small>Shows the gift card page (/gift-cards).</small>
          </span>
          <span className={ui.switch}>
            <input type="checkbox" checked={on} onChange={(x) => setOn(x.target.checked)} />
            <span />
          </span>
        </label>
        <div className={ui.field}>
          <label htmlFor={f('amounts')} className={ui.label}>Amounts in dollars</label>
          <input id={f('amounts')} className={ui.input} value={amounts} onChange={(x) => setAmounts(x.target.value)} aria-describedby={f('amounts-help')} />
          <p id={f('amounts-help')} className={ui.help}>Up to 6, separated by commas, $5 to $1,000 each. For example: 25, 50, 100.</p>
        </div>
        <label className={ui.toggle}>
          <span className={ui.toggleText}>
            Allow “other amount”
            <small>The buyer types an amount within your range.</small>
          </span>
          <span className={ui.switch}>
            <input type="checkbox" checked={otherOn} onChange={(x) => setOtherOn(x.target.checked)} />
            <span />
          </span>
        </label>
        {otherOn && (
          <div className={ui.two}>
            <div className={ui.field}>
              <label htmlFor={f('min')} className={ui.label}>Lowest</label>
              <input id={f('min')} className={ui.input} inputMode="decimal" value={min} onChange={(x) => setMin(x.target.value)} />
            </div>
            <div className={ui.field}>
              <label htmlFor={f('max')} className={ui.label}>Highest</label>
              <input id={f('max')} className={ui.input} inputMode="decimal" value={max} onChange={(x) => setMax(x.target.value)} />
            </div>
          </div>
        )}
        <div className={ui.field}>
          <label htmlFor={f('cap')} className={ui.label}>Daily limit on gift card sales</label>
          <input id={f('cap')} className={ui.input} inputMode="decimal" value={cap} onChange={(x) => setCap(x.target.value)} style={{ maxWidth: 160 }} aria-describedby={f('cap-help')} />
          <p id={f('cap-help')} className={ui.help}>
            In dollars, all buyers together, over any 24 hours. Gift cards are a favorite way to spend stolen cards, so a
            limit caps what a fraud wave can cost. Each buyer can also buy at most 5 a day.
          </p>
        </div>
        <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        {msg && <p className={styles.msg} data-tone={msg.tone} role="status">{msg.text}</p>}
      </form>
    </details>
  );
}
