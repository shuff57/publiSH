'use client';

import { useId, useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import type { ServiceEmail } from '@/lib/service-emails';
import { LIMITS, MAX_DAYS, MIN_DAYS } from '@/lib/service-emails';

const COPY: Record<ServiceEmail['kind'], { title: string; on: string; onHelp: string; help: string }> = {
  review_request: {
    title: 'Review email after an order',
    on: 'Send the review email',
    onHelp: 'Every buyer, once per order. Off until you switch it on.',
    help:
      'Asks each buyer to review their order in your Guest Book, a few days after you mark it delivered or picked up. The email adds the review button, your Google review link if you have one, and a “Don’t ask me again” link that is honoured on every later order. It is about their own order, so keep it to that: no offers or discounts.',
  },
  cart_reminder: {
    title: 'Cart reminder',
    on: 'Offer “Email me a reminder if I don’t finish”',
    onHelp: 'An unticked box at checkout and class booking. Off until you switch it on.',
    help:
      'Only people who tick the box get one email, about 3 hours later, if they haven’t paid by then. It lists what they chose, links back to their cart (or the class) and says why it came. No offers, and at most one a week to the same address. Its words are fixed.',
  },
  form_autoreply: {
    title: 'Automatic thank-you email',
    on: 'Send it',
    onHelp: 'Only to the address typed into the form. Off until you switch it on.',
    help:
      'A short “we have your message” note, sent as soon as a message arrives. It never repeats what the visitor wrote, not even their name, and goes at most once a day to the same address. It ends with a line saying why it came. Keep it to the message: no offers.',
  },
};

/** Admin → Reviews and Admin → Contacts: one service email (lib/service-emails.ts), switched on and worded. */
export default function ServiceEmailCard({ initial, note }: { initial: ServiceEmail; note?: string }) {
  const id = useId();
  const f = (k: string) => `${id}-${k}`;
  const [e, setE] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);
  const c = COPY[e.kind];
  const review = e.kind === 'review_request';
  // The cart reminder's words are fixed (lib/email/templates/cart-reminder.ts): only the switch is saved.
  const fixed = e.kind === 'cart_reminder';

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/service-emails', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: e.kind, enabled: e.enabled, days: e.days, subject: e.subject, heading: e.heading, body: e.body }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: ServiceEmail } | undefined;
    setBusy(false);
    if (res?.ok && json?.success && json.data) {
      setE(json.data);
      setMsg({ tone: 'ok', text: json.data.enabled ? 'Saved. It’s on.' : 'Saved. It’s off.' });
    } else setMsg({ tone: 'error', text: json?.error || 'Could not save' });
  }

  return (
    <form className={ui.section} onSubmit={save} noValidate aria-labelledby={f('title')}>
      <h2 id={f('title')} className={ui.sectionTitle}>{c.title}</h2>
      <p className={ui.sectionHelp}>{c.help}</p>
      {note && <p className={ui.help}>{note}</p>}
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          {c.on}
          <small>{c.onHelp}</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={e.enabled} onChange={(x) => setE({ ...e, enabled: x.target.checked })} />
          <span />
        </span>
      </label>
      {review && (
        <div className={ui.field}>
          <label htmlFor={f('days')} className={ui.label}>Days after delivery or pickup</label>
          <input
            id={f('days')}
            className={ui.input}
            type="number"
            inputMode="numeric"
            min={MIN_DAYS}
            max={MAX_DAYS}
            value={e.days}
            onChange={(x) => setE({ ...e, days: Number(x.target.value) })}
            style={{ maxWidth: 120 }}
            aria-describedby={f('days-help')}
          />
          <p id={f('days-help')} className={ui.help}>{MIN_DAYS} to {MAX_DAYS} days. 7 gives most people time to use what they bought.</p>
        </div>
      )}
      {fixed ? (
        <div className={ui.field}>
          <p className={ui.label}>What it says</p>
          <p className={ui.help}>Subject: {e.subject}. {e.body}</p>
        </div>
      ) : (
      <div className={ui.field}>
        <label htmlFor={f('subject')} className={ui.label}>Subject</label>
        <input id={f('subject')} className={ui.input} value={e.subject} maxLength={LIMITS.subject} onChange={(x) => setE({ ...e, subject: x.target.value })} />
      </div>
      )}
      {review && (
        <div className={ui.field}>
          <label htmlFor={f('heading')} className={ui.label}>Heading</label>
          <input id={f('heading')} className={ui.input} value={e.heading} maxLength={LIMITS.heading} onChange={(x) => setE({ ...e, heading: x.target.value })} />
        </div>
      )}
      {!fixed && (
      <div className={ui.field}>
        <label htmlFor={f('body')} className={ui.label}>Message</label>
        <textarea id={f('body')} className={ui.textarea} value={e.body} maxLength={LIMITS.body} onChange={(x) => setE({ ...e, body: x.target.value })} aria-describedby={f('body-help')} />
        <p id={f('body-help')} className={ui.help}>
          Plain words only, no web addresses: the email adds its own links. Leave a blank line between paragraphs.
          {e.starter ? ' This is the starter wording; change it to sound like you.' : ''}
        </p>
      </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="submit" className={ui.primary} disabled={busy}>Save</button>
      </div>
    </form>
  );
}
