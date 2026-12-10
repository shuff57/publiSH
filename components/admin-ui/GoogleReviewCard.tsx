'use client';

import { useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Reviews: the site's Google review link (lib/review-links.ts). Offered next to the Guest Book in the
 * order review email and form, sent the day after a class, and from "Send a review link" in Contacts.
 */
export default function GoogleReviewCard({ url: start }: { url: string }) {
  const [url, setUrl] = useState(start);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/review-link', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { url: string } };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setUrl(json.data.url);
      setMsg({ tone: 'ok', text: json.data.url ? 'Saved.' : 'Removed. Nobody is asked for a Google review now.' });
    } else setMsg({ tone: 'error', text: json.error || 'Could not save' });
  }

  return (
    <form className={ui.section} onSubmit={save} noValidate aria-labelledby="gr-title">
      <h2 id="gr-title" className={ui.sectionTitle}>Reviews on Google</h2>
      <p className={ui.sectionHelp}>
        Paste the link from your Google Business Profile (&ldquo;Ask for reviews&rdquo;). It is offered next to the Guest Book in every order&rsquo;s review
        email, sent once the day after a class, and sent from &ldquo;Send a review link&rdquo; on a person in Contacts. Everyone gets the same
        request: nobody is asked how it went first, and nothing is offered in return, as Google and the FTC require.
      </p>
      <div className={ui.field}>
        <label htmlFor="gr-url" className={ui.label}>Google review link</label>
        <input id="gr-url" className={ui.input} value={url} maxLength={300} placeholder="https://g.page/r/…/review" autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="submit" className={ui.primary} disabled={busy}>Save link</button>
      </div>
    </form>
  );
}
