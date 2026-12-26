'use client';

import { useState } from 'react';
import type { ShareSettings } from '@/lib/share-buttons';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Settings: share buttons (lib/share-buttons.ts). One switch for the site, then where they show: product
 * pages, class pages, and any page the owner adds a Share section to. `shop`/`classes`: which of those this site has;
 * `item`: what one thing for sale is called here (lib/shop-words.ts), e.g. "piece" or "product".
 */
export default function ShareButtonsCard({ settings, shop, classes, item = 'product' }: { settings: ShareSettings; shop: boolean; classes: boolean; item?: string }) {
  const [s, setS] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  async function save(next: ShareSettings) {
    const before = s;
    setS(next);
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/share-buttons', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: ShareSettings };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setS(json.data);
      setMsg({ tone: 'ok', text: 'Saved. Pages show the change within a minute.' });
    } else {
      setS(before);
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  const row = (key: keyof ShareSettings, title: string, help: string, disabled = false) => (
    <label className={ui.toggle}>
      <span className={ui.toggleText}>
        {title}
        <small>{help}</small>
      </span>
      <span className={ui.switch}>
        <input type="checkbox" checked={s[key]} disabled={busy || disabled} onChange={(e) => save({ ...s, [key]: e.target.checked })} />
        <span />
      </span>
    </label>
  );

  return (
    <section className={ui.section} aria-labelledby="sb-title">
      <h2 id="sb-title" className={ui.sectionTitle}>Share buttons</h2>
      <p className={ui.sectionHelp}>
        Buttons that let a visitor share a page on Facebook, Pinterest, X or Bluesky, or send it by email. On phones there is a Share button for the
        phone&rsquo;s own apps too. They are plain links: nothing from those networks loads on your site, and nobody is tracked or counted.
      </p>
      {row('on', 'Show share buttons', s.on ? 'On. Turn off to take them off every page.' : 'Off. Nothing shows until you turn this on.')}
      {shop && row('products', `On every ${item} page`, 'Under Add to cart.', !s.on)}
      {classes && row('classes', 'On every class page', 'Under the class details.', !s.on)}
      <p className={ui.help}>
        On any other page, add a <strong>Share</strong> section where you want them, in Admin&nbsp;→&nbsp;Pages.
      </p>
      <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
    </section>
  );
}
