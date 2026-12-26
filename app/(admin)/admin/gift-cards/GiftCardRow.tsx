'use client';

// One gift card in Admin → Gift cards, with its actions (app/api/admin/gift-cards/[id]). Each asks first where it moves
// money or can't be undone.
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '../admin-ui.module.css';
import styles from '../contacts/contacts.module.css';
import type { AdminCard } from '@/lib/gift-admin';

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const STATUS = { active: 'Active', closed: 'Closed', replaced: 'Replaced', frozen: 'Frozen' } as const;

export default function GiftCardRow({ c }: { c: AdminCard }) {
  const id = useId();
  const router = useRouter();
  const [open, setOpen] = useState<'replace' | 'adjust' | null>(null);
  const [toName, setToName] = useState(c.recipientName ?? '');
  const [toEmail, setToEmail] = useState(c.recipientEmail ?? '');
  const [adjust, setAdjust] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function act(body: object, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/admin/gift-cards/${c.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { message: string } } | undefined;
    setBusy(false);
    if (json?.success && json.data) {
      setMsg({ tone: 'ok', text: json.data.message });
      setOpen(null);
      router.refresh();
    } else setMsg({ tone: 'error', text: json?.error || 'That didn’t work. Try again.' });
  }

  const active = c.status === 'active';
  return (
    <li className={ui.section} style={{ gap: 8 }}>
      <p style={{ margin: 0 }}>
        <strong translate="no">••{c.last4}</strong> · {money(c.balanceCents)} of {money(c.issuedCents)}
        {c.kind === 'promo' ? ` · promotional${c.expiresAt ? `, use by ${c.expiresAt}` : ''}` : ''} · {STATUS[c.status]}
        {c.heldCents > 0 ? ` · ${money(c.heldCents)} held for an order` : ''}
      </p>
      {c.heldCents > 0 && (
        <p className={ui.help}>
          Held money comes back by itself two hours after an order is left unpaid.{' '}
          <button
            type="button"
            className={ui.secondary}
            disabled={busy}
            onClick={() => void act({ action: 'release' }, 'Settle what this card holds now? An unpaid order is cancelled and its money comes back to the card; a paid one is charged. A payment going through is left alone.')}
          >
            Release hold
          </button>
        </p>
      )}
      <p className={ui.help}>
        {c.buyerEmail ? `Bought by ${c.buyerEmail}. ` : ''}
        {c.recipientEmail ? (c.recipientName ? `For ${c.recipientName} (${c.recipientEmail}). ` : `For ${c.recipientEmail}. `) : ''}
        {c.deliveredAt ? `Sent ${c.deliveredAt.slice(0, 10)}.` : c.sendOn ? `Goes on ${c.sendOn}.` : 'Not sent yet.'}
      </p>
      {c.status === 'frozen' && (
        <p className={ui.help}>
          Its purchase is disputed with the bank (or the bank asked about it), so it can&rsquo;t be used for now. It opens again by itself
          when Stripe says the dispute was won or the question closed.{' '}
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => void act({ action: 'unfreeze' }, 'Unfreeze this card? Only do this once the bank has settled it in your favour.')}>
            Unfreeze
          </button>
        </p>
      )}
      {active && (
        <span className={styles.tagAdd}>
          {c.sendable && !c.deliveredAt && (
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => void act({ action: 'send' }, 'Send this gift card now?')}>Send now</button>
          )}
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => setOpen(open === 'replace' ? null : 'replace')}>Replace</button>
          {c.kind === 'purchased' && c.balanceCents > 0 && c.heldCents === 0 && (
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => void act({ action: 'cashout' }, `Record that you paid out ${money(c.balanceCents)}? The card closes.`)}>Cash out</button>
          )}
          {(c.purchaseId ?? c.originPurchaseId) && c.balanceCents > 0 && c.heldCents === 0 && (
            <button type="button" className={ui.secondary} disabled={busy} onClick={() => void act({ action: 'refund' }, `Refund the unspent ${money(c.balanceCents)} to the buyer's card through Stripe? It comes off the gift card.`)}>Refund unspent</button>
          )}
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => setOpen(open === 'adjust' ? null : 'adjust')}>Adjust</button>
          {c.balanceCents === 0 && c.heldCents === 0 && (
            <button type="button" className={ui.danger} disabled={busy} onClick={() => void act({ action: 'close' }, 'Close this card?')}>Close</button>
          )}
        </span>
      )}
      {open === 'replace' && (
        <form
          className={ui.two}
          onSubmit={(e) => {
            e.preventDefault();
            void act({ action: 'replace', toName, toEmail }, `Replace ••${c.last4}? Its code stops working, and a new card with ${money(c.balanceCents)} goes to ${toEmail}.`);
          }}
        >
          <div className={ui.field}>
            <label htmlFor={`${id}-n`} className={ui.label}>Their name</label>
            <input id={`${id}-n`} className={ui.input} value={toName} maxLength={60} onChange={(e) => setToName(e.target.value)} />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-e`} className={ui.label}>Send the new card to</label>
            <input id={`${id}-e`} type="email" className={ui.input} value={toEmail} onChange={(e) => setToEmail(e.target.value)} />
          </div>
          <button type="submit" className={ui.primary} disabled={busy}>Replace and send</button>
        </form>
      )}
      {open === 'adjust' && (
        <form
          className={ui.two}
          onSubmit={(e) => {
            e.preventDefault();
            void act({ action: 'adjust', cents: Math.round(Number(adjust.replace(/[$,\s]/g, '')) * 100), reason });
          }}
        >
          <div className={ui.field}>
            <label htmlFor={`${id}-a`} className={ui.label}>Add (or take off, with −)</label>
            <input id={`${id}-a`} className={ui.input} inputMode="decimal" value={adjust} onChange={(e) => setAdjust(e.target.value)} placeholder="5.00 or -5.00" />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-r`} className={ui.label}>Why</label>
            <input id={`${id}-r`} className={ui.input} value={reason} maxLength={100} onChange={(e) => setReason(e.target.value)} />
          </div>
          <button type="submit" className={ui.primary} disabled={busy}>Save</button>
        </form>
      )}
      {msg && <p className={styles.msg} data-tone={msg.tone} role="status">{msg.text}</p>}
    </li>
  );
}
