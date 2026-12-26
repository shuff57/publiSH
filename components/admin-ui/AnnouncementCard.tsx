'use client';

import { useState } from 'react';
import { MAX_ANNOUNCEMENT } from '@/lib/announcement';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/** Admin → Settings on a drop shop: the scrolling notice above the header (lib/announcement.ts). */
export default function AnnouncementCard({ initial }: { initial: { text: string; visible: boolean; bgColor: string; textColor: string } }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    try {
      const res = await fetch('/api/admin/announcement', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      setMsg(res.ok && json.success ? { tone: 'ok', text: 'Saved. Visitors may take up to a minute to see it.' } : { tone: 'error', text: json.error || 'Could not save' });
    } catch {
      setMsg({ tone: 'error', text: 'Could not reach the site. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={ui.section} onSubmit={save} noValidate aria-labelledby="ann-title">
      <h2 id="ann-title" className={ui.sectionTitle}>Announcement bar</h2>
      <p className={ui.sectionHelp}>A line that scrolls across the top of every page, for a new drop or a sale.</p>
      <div className={ui.field}>
        <label htmlFor="ann-text" className={ui.label}>Words</label>
        <input id="ann-text" className={ui.input} value={v.text} maxLength={MAX_ANNOUNCEMENT} onChange={(e) => setV({ ...v, text: e.target.value })} />
      </div>
      <div className={ui.field}>
        <label htmlFor="ann-bg" className={ui.label}>Bar colour</label>
        <input id="ann-bg" type="color" value={v.bgColor} onChange={(e) => setV({ ...v, bgColor: e.target.value })} />
      </div>
      <div className={ui.field}>
        <label htmlFor="ann-fg" className={ui.label}>Text colour</label>
        <input id="ann-fg" type="color" value={v.textColor} onChange={(e) => setV({ ...v, textColor: e.target.value })} />
      </div>
      <div className={ui.field}>
        <label className={ui.label}>
          <input type="checkbox" checked={v.visible} onChange={(e) => setV({ ...v, visible: e.target.checked })} /> Show the bar
        </label>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="submit" className={ui.primary} disabled={busy}>Save announcement</button>
      </div>
    </form>
  );
}
