'use client';

// A class or course's details (Admin → Classes). New: creates it and opens its page to add dates.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export interface ClassFields {
  name: string;
  kind: 'class' | 'course';
  summary: string;
  description: string;
  image: string;
  price: string;
  pay: 'online' | 'there';
  seats: string;
  place: string;
  cancelHours: string;
  visible: boolean;
}

const BLANK: ClassFields = { name: '', kind: 'class', summary: '', description: '', image: '', price: '0', pay: 'there', seats: '8', place: '', cancelHours: '24', visible: true };

export default function ClassForm({ id, initial = BLANK, canPayOnline = false }: { id?: number; initial?: ClassFields; canPayOnline?: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const set = <K extends keyof ClassFields>(k: K, v: ClassFields[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(id ? `/api/admin/classes/${id}` : '/api/admin/classes', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f, seats: Number(f.seats), cancelHours: Number(f.cancelHours) }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { id: number } };
    setBusy(false);
    if (!res.ok || !json.success) return setMsg({ tone: 'error', text: json.error || 'Could not save.' });
    if (!id && json.data) return router.push(`/admin/classes/${json.data.id}`);
    setMsg({ tone: 'ok', text: 'Saved.' });
    router.refresh();
  }

  async function archive() {
    if (!id || !window.confirm('Take this class off the site? Its past bookings stay in the records.')) return;
    const res = await fetch(`/api/admin/classes/${id}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (res.ok && json.success) router.push('/admin/classes');
    else setMsg({ tone: 'error', text: json.error || 'Could not remove it.' });
  }

  const field = (k: 'name' | 'summary' | 'place', label: string, max: number, help?: string) => (
    <div className={ui.field}>
      <label htmlFor={`cl-${k}`} className={ui.label}>{label}</label>
      <input id={`cl-${k}`} className={ui.input} maxLength={max} value={f[k]} onChange={(e) => set(k, e.target.value)} required={k === 'name'} />
      {help && <p className={ui.help}>{help}</p>}
    </div>
  );

  return (
    <form className={ui.form} onSubmit={save}>
      {field('name', 'Name', 90)}
      {!id && (
        <div className={ui.field}>
          <span className={ui.label}>Kind</span>
          <div className={ui.segmented} role="radiogroup" aria-label="Kind">
            {(['class', 'course'] as const).map((k) => (
              <label key={k} className={ui.segment}>
                <input type="radio" name="kind" checked={f.kind === k} onChange={() => set('kind', k)} />
                <span>{k === 'class' ? 'Class' : 'Course'}<small>{k === 'class' ? 'People book one date' : 'Booked once, all dates'}</small></span>
              </label>
            ))}
          </div>
        </div>
      )}
      {field('summary', 'One line about it', 200, 'Shown on the list of classes.')}
      <div className={ui.field}>
        <label htmlFor="cl-description" className={ui.label}>About the class</label>
        <textarea id="cl-description" className={ui.textarea} rows={5} maxLength={4000} value={f.description} onChange={(e) => set('description', e.target.value)} />
        <p className={ui.help}>What people make or learn, what to bring, who it is for.</p>
      </div>
      <div className={ui.field}>
        <span className={ui.label}>Photo</span>
        <PhotoPicker value={f.image ? [f.image] : []} onChange={(u) => set('image', u[0] ?? '')} folder="classes" single />
      </div>
      <div className={ui.three}>
        <div className={ui.field}>
          <label htmlFor="cl-price" className={ui.label}>Price per seat ($)</label>
          <input id="cl-price" className={ui.input} inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} />
        </div>
        <div className={ui.field}>
          <label htmlFor="cl-seats" className={ui.label}>Seats{f.kind === 'course' ? ' (whole course)' : ' per date'}</label>
          <input id="cl-seats" className={ui.input} type="number" min={1} max={500} value={f.seats} onChange={(e) => set('seats', e.target.value)} />
        </div>
        <div className={ui.field}>
          <label htmlFor="cl-cancel" className={ui.label}>Refund cut-off (hours before)</label>
          <input id="cl-cancel" className={ui.input} type="number" min={0} max={720} value={f.cancelHours} onChange={(e) => set('cancelHours', e.target.value)} />
        </div>
      </div>
      <div className={ui.field}>
        <span className={ui.label}>Paying</span>
        <div className={ui.segmented} role="radiogroup" aria-label="Paying">
          <label className={ui.segment}>
            <input type="radio" name="pay" checked={f.pay === 'there'} onChange={() => set('pay', 'there')} />
            <span>Pay there</span>
          </label>
          <label className={ui.segment} aria-disabled={!canPayOnline || undefined}>
            <input type="radio" name="pay" checked={f.pay === 'online'} disabled={!canPayOnline} onChange={() => set('pay', 'online')} />
            <span>Pay online when booking</span>
          </label>
        </div>
        {!canPayOnline && <p className={ui.help}>Paying online needs the shop&rsquo;s Stripe account.</p>}
      </div>
      {field('place', 'Where', 200, 'An address, or “Online” when every date has a link.')}
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          Show it on the site
          <small>Hidden classes stay here; their booking page is not on the site.</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={f.visible} onChange={(e) => set('visible', e.target.checked)} />
          <span />
        </span>
      </label>
      {msg && <p className={ui.help} role={msg.tone === 'error' ? 'alert' : 'status'} style={msg.tone === 'error' ? { color: 'var(--error-text, #b42318)' } : undefined}>{msg.text}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Saving…' : id ? 'Save' : 'Make it, then add dates'}</button>
        {id && <button type="button" className={ui.danger} onClick={archive}>Remove</button>}
      </div>
    </form>
  );
}
