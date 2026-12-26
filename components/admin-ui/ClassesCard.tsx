'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/** Admin → Settings: the switch for classes and courses (lib/site-features.ts). */
export default function ClassesCard({ on }: { on: boolean }) {
  const router = useRouter();
  const [checked, setChecked] = useState(on);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(next: boolean) {
    setChecked(next);
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/features', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ classes: next }) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { success?: boolean; error?: string } | null;
    setBusy(false);
    if (res?.ok && json?.success) {
      setMsg({ tone: 'ok', text: next ? 'Classes are on. You’ll find them under Classes, at the top.' : 'Classes are off. Nothing was deleted.' });
      // The menu at the top gains or loses Classes.
      router.refresh();
    } else {
      setChecked(!next);
      setMsg({ tone: 'error', text: json?.error || 'Could not save' });
    }
  }

  return (
    <section className={ui.section} id="classes" aria-labelledby="classes-switch-title" style={{ scrollMarginTop: '5rem' }}>
      <h2 id="classes-switch-title" className={ui.sectionTitle}>Classes</h2>
      <p className={ui.sectionHelp}>
        Teach classes or courses and let people book a seat. Switching this on adds Classes here in your admin, a Classes page to your website and
        what it needs to say about bookings to your terms and privacy pages. If you have changed your website’s menu yourself, add the Classes link
        there too.
      </p>
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          Offer classes
          <small>{checked ? 'On. Switching off keeps your classes and past bookings.' : 'Off. Visitors see nothing about classes.'}</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={checked} disabled={busy} onChange={(e) => save(e.target.checked)} />
          <span />
        </span>
      </label>
      <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
    </section>
  );
}
