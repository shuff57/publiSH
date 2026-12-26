'use client';

// Admin → Classes → Passes (lib/class-passes.ts): the switch and daily limit, the kinds of pass on sale, and each pass
// sold with its Refund, Try again and Send a new code buttons.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

type Msg = { tone: 'ok' | 'error'; text: string } | null;
const ERR = { color: 'var(--error-text, #b42318)' };
const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null);
  const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: Record<string, unknown> } | undefined;
  return res?.ok && json?.success ? { ok: true, data: json.data } : { ok: false, error: json?.error || 'Something went wrong. Please try again.' };
}

function Note({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={ui.help} role={msg.tone === 'error' ? 'alert' : 'status'} style={msg.tone === 'error' ? ERR : undefined}>
      {msg.text}
    </p>
  );
}

export function PassSettingsForm({ enabled, dailyCapCents, sellable }: { enabled: boolean; dailyCapCents: number; sellable: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [cap, setCap] = useState(String(dailyCapCents / 100));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r = await call('/api/admin/class-passes', 'POST', { settings: { enabled: on, dailyCapCents: Math.round(Number(cap) * 100) } });
    setBusy(false);
    setMsg(r.ok ? { tone: 'ok', text: 'Saved.' } : { tone: 'error', text: r.error! });
    if (r.ok) router.refresh();
  }
  return (
    <form className={ui.form} style={{ paddingBottom: 0 }} onSubmit={save}>
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          Sell class passes
          <small>{sellable ? 'Visitors buy them at /classes/passes.' : 'Coming soon: passes can be set up now and switched on once booking with them is ready.'}</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={on} disabled={!sellable} onChange={(e) => setOn(e.target.checked)} />
          <span />
        </span>
      </label>
      <div className={ui.field}>
        <label htmlFor="cp-cap" className={ui.label}>Most sold in a day ($)</label>
        <input id="cp-cap" className={ui.input} inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
        <p className={ui.help}>A limit against stolen cards. Purchases past it wait until the next day.</p>
      </div>
      <Note msg={msg} />
      <div>
        <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

export interface TypeFields {
  name: string;
  kind: 'pack' | 'term';
  credits: string;
  termDays: string;
  price: string;
  scope: 'all' | 'chosen';
  classIds: number[];
  visible: boolean;
}
const BLANK: TypeFields = { name: '', kind: 'pack', credits: '5', termDays: '30', price: '', scope: 'all', classIds: [], visible: true };

export function PassTypeForm({ id, initial = BLANK, classes }: { id?: number; initial?: TypeFields; classes: { id: number; name: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const set = <K extends keyof TypeFields>(k: K, v: TypeFields[K]) => setF((x) => ({ ...x, [k]: v }));
  const pre = id ? `pt-${id}` : 'pt-new';

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const type = {
      name: f.name,
      kind: f.kind,
      credits: Number(f.credits),
      termDays: Number(f.termDays),
      priceCents: Math.round(Number(f.price) * 100),
      scope: f.scope,
      classIds: f.classIds,
      visible: f.visible,
    };
    const r = id ? await call(`/api/admin/class-passes/types/${id}`, 'PUT', type) : await call('/api/admin/class-passes', 'POST', { type });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: 'error', text: r.error! });
    setMsg({ tone: 'ok', text: id ? 'Saved. Passes already sold keep what they were bought as.' : 'Added.' });
    if (!id) setF(BLANK);
    router.refresh();
  }
  async function archive() {
    if (!id || !window.confirm('Stop selling this pass for good? Passes already sold keep working.')) return;
    const r = await call(`/api/admin/class-passes/types/${id}`, 'DELETE');
    if (r.ok) router.refresh();
    else setMsg({ tone: 'error', text: r.error! });
  }
  const toggleClass = (c: number) => set('classIds', f.classIds.includes(c) ? f.classIds.filter((x) => x !== c) : [...f.classIds, c]);

  return (
    <form className={ui.form} style={{ paddingBottom: 0 }} onSubmit={save}>
      <div className={ui.field}>
        <label htmlFor={`${pre}-name`} className={ui.label}>Name</label>
        <input id={`${pre}-name`} className={ui.input} maxLength={60} value={f.name} onChange={(e) => set('name', e.target.value)} required placeholder="5-class pack" />
      </div>
      <div className={ui.field}>
        <span className={ui.label}>Kind</span>
        <div className={ui.segmented} role="radiogroup" aria-label="Kind">
          <label className={ui.segment}>
            <input type="radio" name={`${pre}-kind`} checked={f.kind === 'pack'} onChange={() => set('kind', 'pack')} />
            <span>Pack of classes<small>Never expires</small></span>
          </label>
          <label className={ui.segment}>
            <input type="radio" name={`${pre}-kind`} checked={f.kind === 'term'} onChange={() => set('kind', 'term')} />
            <span>Unlimited for a time<small>Ends, never renews</small></span>
          </label>
        </div>
      </div>
      <div className={ui.two}>
        {f.kind === 'pack' ? (
          <div className={ui.field}>
            <label htmlFor={`${pre}-credits`} className={ui.label}>Classes in the pack</label>
            <input id={`${pre}-credits`} className={ui.input} type="number" min={1} max={100} value={f.credits} onChange={(e) => set('credits', e.target.value)} />
          </div>
        ) : (
          <div className={ui.field}>
            <label htmlFor={`${pre}-days`} className={ui.label}>Days it runs</label>
            <input id={`${pre}-days`} className={ui.input} type="number" min={1} max={365} value={f.termDays} onChange={(e) => set('termDays', e.target.value)} />
            <p className={ui.help}>From the day it’s bought, up to 365. One place on each date.</p>
          </div>
        )}
        <div className={ui.field}>
          <label htmlFor={`${pre}-price`} className={ui.label}>Price ($)</label>
          <input id={`${pre}-price`} className={ui.input} inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} required />
        </div>
      </div>
      <div className={ui.field}>
        <span className={ui.label}>Which classes</span>
        <div className={ui.segmented} role="radiogroup" aria-label="Which classes">
          <label className={ui.segment}>
            <input type="radio" name={`${pre}-scope`} checked={f.scope === 'all'} onChange={() => set('scope', 'all')} />
            <span>All classes<small>Including new ones</small></span>
          </label>
          <label className={ui.segment}>
            <input type="radio" name={`${pre}-scope`} checked={f.scope === 'chosen'} onChange={() => set('scope', 'chosen')} />
            <span>Chosen classes</span>
          </label>
        </div>
        {f.scope === 'chosen' && (
          <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 6 }}>
            <legend className={ui.help}>Courses (booked once for all their dates) can’t be booked with a pass.</legend>
            {classes.map((c) => (
              <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 32 }}>
                <input type="checkbox" checked={f.classIds.includes(c.id)} onChange={() => toggleClass(c.id)} />
                <span>{c.name}</span>
              </label>
            ))}
            {!classes.length && <p className={ui.help}>No classes yet.</p>}
          </fieldset>
        )}
      </div>
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          On sale
          <small>Hidden passes aren’t offered; passes already sold keep working.</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={f.visible} onChange={(e) => set('visible', e.target.checked)} />
          <span />
        </span>
      </label>
      <Note msg={msg} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Saving…' : id ? 'Save' : 'Add this pass'}</button>
        {id && <button type="button" className={ui.danger} onClick={archive}>Stop selling</button>}
      </div>
    </form>
  );
}

export function PassActions({ id, status, refundCents, refundFailed, pendingCents }: { id: number; status: string; refundCents: number; refundFailed: boolean; pendingCents: number | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  async function run(body: Record<string, unknown>, done: string, ask?: string) {
    if (ask && !window.confirm(ask)) return;
    setBusy(true);
    setMsg(null);
    const r = await call(`/api/admin/class-passes/${id}`, 'POST', body);
    setBusy(false);
    setMsg(r.ok ? { tone: 'ok', text: done } : { tone: 'error', text: r.error! });
    if (r.ok) router.refresh();
  }
  return (
    <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {status === 'active' && refundCents > 0 && (
          <button
            type="button"
            className={ui.secondary}
            disabled={busy}
            onClick={() => run({ action: 'refund', cents: refundCents }, 'Refunded.', `Refund ${usd(refundCents)} to the card it was paid with, and close the pass? Classes already booked with it stay booked.`)}
          >
            Refund {usd(refundCents)}
          </button>
        )}
        {status === 'refunding' && (
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => run({ action: 'retry' }, 'Refunded.')}>
            {refundFailed ? `Try the ${usd(pendingCents ?? 0)} refund again` : 'Check the refund'}
          </button>
        )}
        {status === 'refunded' && refundFailed && (
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => run({ action: 'cleared' }, 'Cleared.', 'Did you refund it again in Stripe? This clears the warning.')}>
            I refunded it again in Stripe
          </button>
        )}
        {status === 'active' && (
          <button type="button" className={ui.ghost} disabled={busy} onClick={() => run({ action: 'resend' }, 'A new code is on its way to the holder.', 'Email the holder a new code? Their old code and link stop working.')}>
            Send a new code
          </button>
        )}
      </div>
      <Note msg={msg} />
    </div>
  );
}
