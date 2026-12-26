'use client';

import { Picker } from './Tasks';

import { useState } from 'react';
import { CRAFTS, MARKET_LEAVING } from '@/lib/market-crafts';
import type { MarketListing } from '@/lib/market-listing';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Settings: the shop's listing on publiSH's makers directory (lib/market-listing.ts). Ticking it lists the
 * shop (after publiSH's owner looks at it) and turns Ask AI off on this site. "Refresh now" asks publiSH to read the
 * card again instead of waiting for the daily read.
 */
export default function MarketCard({ listing, connected, aiOnPlan }: { listing: MarketListing; connected: boolean; aiOnPlan: boolean }) {
  const [v, setV] = useState(listing);
  const [savedListed, setSavedListed] = useState(listing.listed);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/market', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: MarketListing & { leaving?: boolean } };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      const { leaving, ...saved } = json.data;
      setV(saved);
      setSavedListed(saved.listed);
      setMsg({
        tone: 'ok',
        text: saved.listed
          ? 'Saved. publiSH reads your card once a day; your shop shows once publiSH has looked at it.'
          : leaving
            ? `Saved. Your listing comes down when publiSH receives the change. ${aiOnPlan ? MARKET_LEAVING : ''}`.trim()
            : 'Saved. Your shop is not in the makers market.',
      });
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  async function refresh() {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Asking publiSH…' });
    const res = await fetch('/api/admin/market/refresh', { method: 'POST' });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    setMsg(res.ok && json.success ? { tone: 'ok', text: 'Asked. publiSH reads your card again within a minute.' } : { tone: 'error', text: json.error || 'Could not ask publiSH' });
  }

  return (
    <form className={ui.section} onSubmit={save} noValidate aria-labelledby="mk-title">
      <h2 id="mk-title" className={ui.sectionTitle}>Makers market</h2>
      <p className={ui.sectionHelp}>
        publiSH’s makers market at publish.lefthanddev.com/makers lists shops of real makers. Each card shows your shop’s name, your maker photo and
        teaser, and up to 8 of your pieces with their photos and prices. Every piece links back here, and people buy from you, on this site.
      </p>
      {!connected && (
        <p className={ui.help} role="note">
          Contact publiSH to connect this site to the Makers market before submitting a listing.
          {savedListed && ' You can still turn off your listing here.'}
        </p>
      )}
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          List my shop in the makers market
          <small>publiSH’s owner looks at every shop before it shows.</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={v.listed} disabled={!connected && !savedListed} onChange={(e) => setV({ ...v, listed: e.target.checked })} />
          <span />
        </span>
      </label>
      {aiOnPlan && (
        <p className={ui.help} role="note">
          While your shop is listed, Ask AI is off on this site, so nothing you write or upload here is sent to an AI provider by us. If you
          untick it, the directory takes your shop down first. {MARKET_LEAVING}
        </p>
      )}
      <div className={ui.field}>
        <Picker label="Craft" disabled={!connected} value={v.craft} onChange={craft => setV({ ...v, craft: craft as MarketListing['craft'] })}
          options={[{ value: '', label: 'Pick one' }, ...CRAFTS.map(c => ({ value: c.slug, label: c.label }))]} />
      </div>
      <div className={ui.field}>
        <label htmlFor="mk-town" className={ui.label}>Town (optional)</label>
        <input id="mk-town" className={ui.input} value={v.town} disabled={!connected} maxLength={60} placeholder="Chico, CA" onChange={(e) => setV({ ...v, town: e.target.value })} />
      </div>
      <div className={ui.field}>
        <label htmlFor="mk-tools" className={ui.label}>How it’s made</label>
        <textarea
          id="mk-tools"
          className={`${ui.input} ${ui.textarea}`}
          value={v.toolsNote}
          disabled={!connected}
          maxLength={300}
          rows={3}
          placeholder="Poured by hand in small batches. Photos are my own; no AI images."
          aria-describedby="mk-tools-help"
          onChange={(e) => setV({ ...v, toolsNote: e.target.value })}
        />
        <p id="mk-tools-help" className={ui.help}>The tools you use, and whether any of it is made or pictured with AI. Shown on your card as you write it.</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        {connected && savedListed && (
          <button type="button" className={ui.secondary} disabled={busy} onClick={refresh}>Refresh now</button>
        )}
        <button type="submit" className={ui.primary} disabled={busy || (!connected && (!savedListed || v.listed))}>Save listing</button>
      </div>
    </form>
  );
}
