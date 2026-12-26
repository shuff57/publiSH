'use client';

import { useEffect, useState } from 'react';
import { customCssAllowedOn, customCssForStyle, MAX_CUSTOM_CSS } from '@/lib/custom-css';
import styles from './PageEditor.module.css';

/**
 * Admin → Pages → Site style → Custom CSS (lib/custom-css.ts). Saved on its own, straight to the site (not part
 * of a page draft), and shown on every page and in the preview, never in the admin.
 */
/**
 * The editor's preview (a same-site frame of /builder/…) gets the saved CSS at once, without a reload that would
 * lose the draft on show. Set as text, so it can't become markup.
 */
function showInPreview(css: string) {
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[src^="/builder/"]')) {
    // The same pages as the site itself: never the preview of a sign-in or payment page.
    if (!customCssAllowedOn(new URL(frame.src, location.href).pathname)) continue;
    const doc = frame.contentDocument;
    if (!doc?.body) continue;
    let el = doc.getElementById('site-custom-css');
    if (!el) {
      el = doc.createElement('style');
      el.id = 'site-custom-css';
      doc.body.appendChild(el);
    }
    el.textContent = customCssForStyle(css);
  }
}

export default function CustomCssField() {
  const [css, setCss] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/site-css')
      .then((r) => r.json() as Promise<{ data?: { css?: string } }>)
      .then((j) => {
        if (!live) return;
        const c = j.data?.css ?? '';
        setCss(c);
        setSaved(c);
      })
      .catch(() => live && setError('Could not load the custom CSS.'));
    return () => {
      live = false;
    };
  }, []);

  async function save() {
    if (css === null) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await fetch('/api/admin/site-css', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ css }) });
      const j = (await res.json()) as { data?: { css?: string }; error?: string };
      if (!res.ok) setError(j.error ?? 'Could not save the custom CSS.');
      else {
        const next = j.data?.css ?? '';
        setSaved(next);
        showInPreview(next);
        setNote('Saved. It is on the site now.');
      }
    } catch {
      setError('Could not save the custom CSS.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.field}>
      <label htmlFor="site-custom-css" className={styles.label}>
        Custom CSS <span className={styles.optional}>optional</span>
      </label>
      <textarea
        id="site-custom-css"
        className={styles.input}
        rows={8}
        spellCheck={false}
        value={css ?? ''}
        disabled={css === null}
        maxLength={MAX_CUSTOM_CSS}
        onChange={(e) => setCss(e.target.value)}
        style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.8125rem' }}
        aria-describedby="site-custom-css-help"
      />
      <p id="site-custom-css-help" className={styles.help}>
        For one-off touches the style options don&rsquo;t cover. Write characters as themselves (no backslashes). Aim at <code>[data-section=&quot;hero&quot;]</code>,{' '}
        <code>[data-part=&quot;title&quot;]</code> or <code>[data-part=&quot;header&quot;]</code>. Pictures and fonts must be on this site or written in (data:). It
        applies to every page straight away, but not to the admin or to sign-in, account and checkout pages.
      </p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {note && <p className={styles.help} role="status">{note}</p>}
      <div>
        <button type="button" className={styles.secondary} disabled={busy || css === null || css === saved} onClick={save}>
          {busy ? 'Saving…' : 'Save custom CSS'}
        </button>
      </div>
    </div>
  );
}
