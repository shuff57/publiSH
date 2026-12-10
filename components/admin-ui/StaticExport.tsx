'use client';

// Admin → Settings → "Download my website": the site as plain pages that open from a folder or any static
// host (lib/static-export.ts). It runs in the owner's own browser: it fetches the site's pages the way a
// visitor sees them, copies their styles, fonts and photos, and zips them, so nothing is built on a server
// and a shop that is not live yet can still be copied (the owner is signed in). Needs the page's scripts.
import { useState } from 'react';
import { DownloadSimple } from '@phosphor-icons/react';
import { buildStaticSite } from '@/lib/static-export-run';
import { zipStream } from '@/lib/zip';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

export default function StaticExport() {
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function run() {
    setState('working');
    setMessage('Finding your pages…');
    try {
      const res = await fetch('/api/admin/export/pages', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Could not list your pages. Sign in again and retry.');
      const { siteName, key, paths } = (await res.json()) as { siteName: string; key: string; paths: string[] };
      const origin = window.location.origin;
      const site = await buildStaticSite(paths, {
        origin,
        siteName,
        parse: (html) => new DOMParser().parseFromString(html, 'text/html'),
        async fetchPage(path) {
          const r = await fetch(path, { credentials: 'same-origin', redirect: 'manual' });
          return r.status === 200 && (r.headers.get('content-type') ?? '').includes('text/html') ? r.text() : null;
        },
        async fetchAsset(k) {
          const r = await fetch(k, { credentials: 'same-origin' });
          return r.ok ? { bytes: new Uint8Array(await r.arrayBuffer()), type: r.headers.get('content-type') ?? '' } : null;
        },
        onProgress: setMessage,
      });
      setMessage('Packing the zip…');
      const blob = await new Response(zipStream(site.entries)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${key}-website-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      setState('done');
      setMessage(`Done: ${site.pages.length} page${site.pages.length === 1 ? '' : 's'}${site.skipped.length ? `, ${site.skipped.length} skipped (not public yet)` : ''}. The README inside lists what a copy cannot do.`);
    } catch (err) {
      setState('error');
      setMessage(err instanceof Error ? err.message : 'The copy did not finish. Try again.');
    }
  }

  return (
    <li className={ui.row}>
      <button type="button" onClick={run} disabled={state === 'working'} className={ui.rowLink} style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer' }}>
        <span className={ui.rowText}>
          <span className={ui.rowName}>Download my website</span>
          <span className={ui.rowMeta} role="status" aria-live="polite">
            {message || 'Your pages as a website you can open from a folder or upload to any host. The shop, forms and email list stay here.'}
          </span>
        </span>
      </button>
      <DownloadSimple size={16} aria-hidden="true" />
    </li>
  );
}
