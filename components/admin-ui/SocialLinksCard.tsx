'use client';
import Choices from '@/components/admin-ui/Choices';


import { useState } from 'react';
import { NETWORKS, type SocialLinks } from '@/lib/social-links';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Settings: the site's social accounts (lib/social-links.ts). Shown as icons in the footer and
 * given to search engines with the business's details. `saved` false: the boxes start from the Instagram
 * and Facebook answers in Get started.
 */
export default function SocialLinksCard({ links, saved }: { links: SocialLinks; saved: boolean }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(NETWORKS.map((n) => [n.key, links[n.key] ?? ''])));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/social-links', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { links: SocialLinks } };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      // Show each one as it was saved (a handle becomes the full address).
      const savedLinks = json.data.links;
      setValues(Object.fromEntries(NETWORKS.map((n) => [n.key, savedLinks[n.key] ?? ''])));
      setMsg({ tone: 'ok', text: 'Saved. Every page shows them within a minute.' });
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  return (
    <form className={ui.section} onSubmit={save} noValidate aria-labelledby="sl-title">
      <h2 id="sl-title" className={ui.sectionTitle}>Social links</h2>
      <p className={ui.sectionHelp}>
        Your accounts elsewhere, as icons at the bottom of every page. Search engines are told they belong to this site too. Paste the address, or
        type the name with its @. Leave a box empty to leave that one out.
        {!saved && Object.values(links).some(Boolean) && ' Filled in from your Get started answers until you save.'}
      </p>
      <Choices noun="social links" labels={NETWORKS.map(n => n.label)}>
      {NETWORKS.map((n) => (
        <div key={n.key} className={ui.field}>
          <label htmlFor={`sl-${n.key}`} className={ui.label}>{n.label}</label>
          <input
            id={`sl-${n.key}`}
            className={ui.input}
            value={values[n.key]}
            maxLength={200}
            placeholder={n.example}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setValues((v) => ({ ...v, [n.key]: e.target.value }))}
          />
        </div>
      ))}
      </Choices>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="submit" className={ui.primary} disabled={busy}>Save social links</button>
      </div>
    </form>
  );
}
