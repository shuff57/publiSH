'use client';

import { useEffect, useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import { REMOVED_NOTE } from '@/lib/credits-words';

/**
 * Admin → Pieces → a piece: "Made with…" (lib/credits-site.ts, app/api/admin/credits). Pick a maker from publiSH's
 * makers market; publiSH emails them, and once they say yes "Made with <name>" shows on this piece's page and in the
 * directory. Either side can take it off at any time.
 */
type State = 'pending' | 'accepted' | 'declined' | 'expired' | 'removed';
interface Data {
  connected: boolean;
  me: { listed: boolean } | null;
  makers: { id: number; name: string; craft: string }[];
  asked: { id: number; slug: string; partnerId: number; partner: string; state: State; hidden: boolean; why: 'off_market' | 'piece_gone' | null }[];
}

const LABEL: Record<State, string> = {
  pending: 'Waiting for their answer',
  accepted: 'Showing',
  declined: 'They said no',
  expired: 'No answer in 30 days',
  removed: 'They took their name off (you can ask again after 30 days)',
};

export default function MadeWithPanel({ pieceId, slug, visible }: { pieceId: number; slug: string; visible: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [partner, setPartner] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/credits')
      .then((r) => r.json() as Promise<{ success?: boolean; data?: Data }>)
      .then((j: { success?: boolean; data?: Data }) => live && setData(j.success && j.data ? j.data : { connected: false, me: null, makers: [], asked: [] }))
      .catch(() => live && setData({ connected: false, me: null, makers: [], asked: [] }));
    return () => {
      live = false;
    };
  }, []);

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Asking publiSH…' });
    const res = await fetch('/api/admin/credits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: Data };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setData(json.data);
      setPartner('');
      setMsg({ tone: 'ok', text: done });
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not ask publiSH' });
    }
  }

  const mine = data?.asked.filter((a) => a.slug === slug) ?? [];
  const askedIds = new Set(mine.filter((a) => a.state !== 'expired').map((a) => a.partnerId));
  const canAsk = !!data?.connected && !!data.me?.listed && visible;

  return (
    <section className={ui.section} aria-labelledby="mw-title">
      <h2 id="mw-title" className={ui.sectionTitle}>Made with…</h2>
      <p className={ui.sectionHelp}>
        Made this piece with another maker on publiSH’s makers market? Ask them here. Once they say yes, “Made with” and their name show on this piece’s
        page and in the directory. You sell it here; how you share the money is between the two of you.
      </p>
      {!data ? (
        <p className={ui.help} role="status">Loading…</p>
      ) : !data.connected ? (
        <p className={ui.help} role="note">This site isn’t connected to publiSH yet, so it can’t ask other makers.</p>
      ) : !data.me?.listed ? (
        <p className={ui.help} role="note">List your shop on the makers market first (Settings → Makers market). Only listed shops can credit a partner.</p>
      ) : !visible ? (
        <p className={ui.help} role="note">Show this piece on the shop first: the credit links to its page.</p>
      ) : null}
      {canAsk && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (partner) void send({ action: 'ask', pieceId, partner: Number(partner) }, 'Asked. We’ve emailed them; it shows once they say yes.');
          }}
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}
        >
          <div className={ui.field} style={{ flex: '1 1 240px', marginBottom: 0 }}>
            <label htmlFor="mw-partner" className={ui.label}>Maker</label>
            <select id="mw-partner" className={ui.select} value={partner} onChange={(e) => setPartner(e.target.value)}>
              <option value="">Pick a maker</option>
              {data.makers
                .filter((m) => !askedIds.has(m.id))
                .map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
            </select>
          </div>
          <button type="submit" className={ui.primary} disabled={busy || !partner}>Ask them</button>
        </form>
      )}
      {mine.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
          {mine.map((a) => (
            <li key={a.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span>
                <strong>{a.partner}</strong> · {a.state === 'accepted' && a.hidden ? (a.why === 'piece_gone' ? 'Not showing: this piece is no longer on the shop' : 'Not showing while one of you is off the market') : LABEL[a.state]}
              </span>
              {(a.state === 'pending' || a.state === 'accepted') && (
                <button type="button" className={ui.secondary} disabled={busy} onClick={() => send({ action: 'remove', id: a.id }, a.state === 'pending' ? 'Request withdrawn.' : REMOVED_NOTE)}>
                  {a.state === 'pending' ? 'Withdraw' : 'Remove'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite" style={{ marginTop: 12 }}>{msg?.text}</p>
    </section>
  );
}
