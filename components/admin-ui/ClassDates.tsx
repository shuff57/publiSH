'use client';

// A class's dates and who is booked (Admin → Classes → a class): add a date, change its online link,
// cancel a date (everyone booked is told and paid bookings refunded), add a booking by hand, cancel one.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

interface DateRow {
  id: number;
  when: string;
  past: boolean;
  cancelled: boolean;
  taken: number;
  onlineUrl: string;
  start: string;
}

interface BookingRow {
  id: number;
  dateId: number | null;
  when: string;
  name: string;
  email: string;
  phone: string | null;
  seats: number;
  status: string;
  pay: string;
  source: string;
  note: string | null;
  refundFailed: boolean;
}

async function call(url: string, method: string, body?: object) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: Record<string, unknown> };
  return { ok: res.ok && !!json.success, error: json.error, data: json.data };
}

export default function ClassDates({ classId, kind, seats, dates, bookings }: { classId: number; kind: 'class' | 'course'; seats: number; dates: DateRow[]; bookings: BookingRow[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [nd, setNd] = useState({ start: '', end: '', onlineUrl: '' });
  const [nb, setNb] = useState({ dateId: '', name: '', email: '', phone: '', seats: '1', force: false });
  const base = `/api/admin/classes/${classId}`;
  const done = (r: { ok: boolean; error?: string }, ok: string) => {
    setMsg(r.ok ? { tone: 'ok', text: ok } : { tone: 'error', text: r.error || 'Something went wrong.' });
    if (r.ok) router.refresh();
    return r.ok;
  };
  const open = dates.filter((d) => !d.cancelled && !d.past);
  const courseTaken = bookings.filter((b) => b.status === 'booked' && b.dateId === null).reduce((n, b) => n + b.seats, 0);

  async function addDate(e: React.FormEvent) {
    e.preventDefault();
    if (done(await call(`${base}/dates`, 'POST', nd), 'Date added.')) setNd({ start: '', end: '', onlineUrl: '' });
  }
  async function cancelDate(d: DateRow) {
    if (!window.confirm(d.taken ? `Cancel ${d.when}? The ${d.taken} people booked are emailed, and paid bookings are refunded.` : `Cancel ${d.when}?`)) return;
    const r = await call(`${base}/dates`, 'DELETE', { dateId: d.id });
    done(r, `Cancelled; ${r.data?.cancelled ?? 0} bookings told.`);
  }
  async function cancelCourse() {
    if (!window.confirm('Cancel the whole course? Everyone booked is emailed, and paid bookings are refunded.')) return;
    const r = await call(`${base}/dates`, 'DELETE', { course: true });
    done(r, `Course cancelled; ${r.data?.cancelled ?? 0} bookings told.`);
  }
  async function saveLink(d: DateRow, url: string) {
    if (url === d.onlineUrl) return;
    done(await call(`${base}/dates`, 'PATCH', { dateId: d.id, onlineUrl: url }), 'Online link saved. People booked see it on their booking page.');
  }
  async function addBooking(e: React.FormEvent) {
    e.preventDefault();
    const r = await call(`${base}/bookings`, 'POST', { ...nb, dateId: kind === 'course' ? null : Number(nb.dateId), seats: Number(nb.seats) });
    if (done(r, 'Booked, and they were emailed their booking link.')) setNb({ dateId: '', name: '', email: '', phone: '', seats: '1', force: false });
  }
  async function cancelBooking(b: BookingRow) {
    if (!window.confirm(`Cancel ${b.name}'s booking? They are emailed${b.pay === 'online' ? ' and refunded' : ''}.`)) return;
    done(await call(`${base}/bookings`, 'DELETE', { bookingId: b.id }), 'Booking cancelled.');
  }

  return (
    <>
      {msg && <p className={ui.help} role={msg.tone === 'error' ? 'alert' : 'status'} style={{ color: msg.tone === 'error' ? 'var(--error-text, #b42318)' : 'var(--text-strong)' }}>{msg.text}</p>}
      <section className={ui.section} aria-labelledby="cl-dates">
        <h2 id="cl-dates" className={ui.sectionTitle}>Dates</h2>
        {kind === 'course' && <p className={ui.help}>{courseTaken} of {seats} seats booked on the course.</p>}
        {dates.length === 0 ? (
          <p className={ui.help}>No dates yet.</p>
        ) : (
          <ul className={ui.rows}>
            {dates.map((d) => (
              <li key={d.id} className={ui.row} style={{ flexWrap: 'wrap', gap: 8 }}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>
                    {d.when} {d.cancelled && <span className={`${ui.badge} ${ui.badgeHidden}`}>Cancelled</span>} {d.past && !d.cancelled && <span className={ui.badge}>Past</span>}
                  </span>
                  {kind === 'class' && <span className={ui.rowMeta}>{d.taken} of {seats} seats booked</span>}
                </span>
                {!d.cancelled && !d.past && (
                  <>
                    <input
                      className={ui.input}
                      style={{ maxWidth: 320 }}
                      defaultValue={d.onlineUrl}
                      placeholder="Online link (https://…), optional"
                      aria-label={`Online link for ${d.when}`}
                      onBlur={(e) => saveLink(d, e.target.value.trim())}
                    />
                    {kind === 'class' && <button type="button" className={ui.ghost} onClick={() => cancelDate(d)}>Cancel date</button>}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {kind === 'course' && open.length > 0 && <button type="button" className={ui.ghost} onClick={cancelCourse}>Cancel the whole course</button>}
        <form className={ui.form} onSubmit={addDate} style={{ marginTop: 16 }}>
          <div className={ui.three}>
            <div className={ui.field}>
              <label htmlFor="nd-start" className={ui.label}>Starts</label>
              <input id="nd-start" type="datetime-local" className={ui.input} value={nd.start} onChange={(e) => setNd({ ...nd, start: e.target.value, end: nd.end || e.target.value })} required />
            </div>
            <div className={ui.field}>
              <label htmlFor="nd-end" className={ui.label}>Ends</label>
              <input id="nd-end" type="datetime-local" className={ui.input} value={nd.end} onChange={(e) => setNd({ ...nd, end: e.target.value })} required />
            </div>
            <div className={ui.field}>
              <label htmlFor="nd-url" className={ui.label}>Online link (optional)</label>
              <input id="nd-url" className={ui.input} placeholder="https://zoom.us/j/…" value={nd.onlineUrl} onChange={(e) => setNd({ ...nd, onlineUrl: e.target.value })} />
            </div>
          </div>
          <p className={ui.help}>A Zoom, Google Meet or live-stream link reaches only people who booked: in their email and on their booking page.</p>
          <div>
            <button type="submit" className={ui.secondary}>Add date</button>
          </div>
        </form>
      </section>

      <section className={ui.section} aria-labelledby="cl-people">
        <h2 id="cl-people" className={ui.sectionTitle}>Who is booked</h2>
        {bookings.length > 0 && (
          <p className={ui.help}>
            <a href={`${base}/bookings`} download>Download the list (CSV)</a>
          </p>
        )}
        {bookings.length === 0 ? (
          <p className={ui.help}>Nobody yet.</p>
        ) : (
          <ul className={ui.rows}>
            {bookings.map((b) => (
              <li key={b.id} className={ui.row}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>
                    {b.name} · {b.seats} {b.seats === 1 ? 'seat' : 'seats'} {b.status === 'cancelled' && <span className={`${ui.badge} ${ui.badgeHidden}`}>Cancelled</span>}{' '}
                    {b.refundFailed && <span className={ui.badge} style={{ color: 'var(--error-text, #b42318)' }}>Refund failed: refund in Stripe</span>}
                  </span>
                  <span className={ui.rowMeta}>
                    {b.when} · {b.email}
                    {b.phone ? ` · ${b.phone}` : ''} · {b.pay === 'online' ? 'paid online' : 'pays there'}
                    {b.source === 'owner' ? ' · added by you' : ''}
                  </span>
                </span>
                {b.status !== 'cancelled' && <button type="button" className={ui.ghost} onClick={() => cancelBooking(b)}>Cancel</button>}
              </li>
            ))}
          </ul>
        )}
        {(kind === 'course' ? open.length > 0 : open.length > 0) && (
          <form className={ui.form} onSubmit={addBooking} style={{ marginTop: 16 }}>
            <h3 className={ui.label}>Add a booking (phone or walk-in)</h3>
            {kind === 'class' && (
              <div className={ui.field}>
                <label htmlFor="nb-date" className={ui.label}>Date</label>
                <select id="nb-date" className={ui.input} value={nb.dateId} onChange={(e) => setNb({ ...nb, dateId: e.target.value })} required>
                  <option value="">Pick a date</option>
                  {open.map((d) => (
                    <option key={d.id} value={d.id}>{d.when}</option>
                  ))}
                </select>
              </div>
            )}
            <div className={ui.three}>
              <div className={ui.field}>
                <label htmlFor="nb-name" className={ui.label}>Name</label>
                <input id="nb-name" className={ui.input} value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} required maxLength={100} />
              </div>
              <div className={ui.field}>
                <label htmlFor="nb-email" className={ui.label}>Email</label>
                <input id="nb-email" type="email" className={ui.input} value={nb.email} onChange={(e) => setNb({ ...nb, email: e.target.value })} required />
              </div>
              <div className={ui.field}>
                <label htmlFor="nb-seats" className={ui.label}>Seats</label>
                <input id="nb-seats" type="number" min={1} max={20} className={ui.input} value={nb.seats} onChange={(e) => setNb({ ...nb, seats: e.target.value })} />
              </div>
            </div>
            <label className={ui.toggle}>
              <span className={ui.toggleText}>Allow it even if that goes past the seat limit</span>
              <span className={ui.switch}>
                <input type="checkbox" checked={nb.force} onChange={(e) => setNb({ ...nb, force: e.target.checked })} />
                <span />
              </span>
            </label>
            <div>
              <button type="submit" className={ui.secondary}>Add booking</button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
