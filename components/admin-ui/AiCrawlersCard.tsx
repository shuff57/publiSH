'use client';

import { useState } from 'react';
import type { AiCrawlerSetting } from '@/lib/ai-crawler-setting';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Settings: keep AI training crawlers away (lib/ai-crawler-setting.ts). One switch, on by default. Search
 * engines and AI search tools are never touched by it.
 */
export default function AiCrawlersCard({ setting }: { setting: AiCrawlerSetting }) {
  const [s, setS] = useState(setting);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(next: AiCrawlerSetting) {
    const before = s;
    setS(next);
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/ai-crawlers', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: AiCrawlerSetting };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setS(json.data);
      setMsg({ tone: 'ok', text: 'Saved. Your site follows it within a minute.' });
    } else {
      setS(before);
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  return (
    <section className={ui.section} aria-labelledby="ai-crawlers-title">
      <h2 id="ai-crawlers-title" className={ui.sectionTitle}>AI training crawlers</h2>
      <p className={ui.sectionHelp}>
        Some AI companies copy websites to train their AI. Search engines, and AI search tools that link back to you, can always visit.
      </p>
      <label className={ui.toggle}>
        <span className={ui.toggleText}>
          Keep AI training crawlers away
          <small>{s.keepAway ? 'On. Turn off to let them read your site like any other visitor.' : 'Off. AI training crawlers can read your site.'}</small>
        </span>
        <span className={ui.switch}>
          <input type="checkbox" checked={s.keepAway} disabled={busy} onChange={(e) => save({ keepAway: e.target.checked })} />
          <span />
        </span>
      </label>
      <p className={ui.help}>
        Your robots.txt asks them to stay away, and your site turns away the ones that say who they are. A scraper that hides what it is can still copy a
        public page.
      </p>
      <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
    </section>
  );
}
