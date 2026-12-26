'use client';

import { Picker } from '@/components/admin-ui/Tasks';

import { useEffect, useRef, useState } from 'react';
import { FONT_ROLES, type FontRole, type SiteTheme } from '@/lib/site-theme';
import type { FontRef } from '@/lib/font-files';
import styles from './SiteStyleControls.module.css';

interface StoredFont {
  file: string;
  family: string;
  variable: boolean;
  size: number;
}

/**
 * Site style → Your own fonts (lib/font-files.ts): add a .woff2 or .woff, then use it for headings, text, handwriting
 * or code. Adding and removing a font happens at once; which font goes where is part of the style, like the rest.
 */
export default function OwnFonts({ value, onChange }: { value: SiteTheme['fontFiles']; onChange: (f: SiteTheme['fontFiles']) => void }) {
  const [fonts, setFonts] = useState<StoredFont[] | null>(null);
  const [family, setFamily] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/fonts')
      .then((r) => r.json() as Promise<{ data?: StoredFont[] }>)
      .then((j) => live && setFonts(j.data ?? []))
      .catch(() => live && setError('Could not load your fonts.'));
    return () => {
      live = false;
    };
  }, []);

  async function add() {
    const file = fileRef.current?.files?.[0];
    if (!file) return setError('Pick a font file.');
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('family', family);
      const res = await fetch('/api/admin/fonts', { method: 'POST', body: form });
      const j = (await res.json()) as { data?: StoredFont; error?: string };
      if (!res.ok || !j.data) setError(j.error ?? 'Could not add the font.');
      else {
        setFonts((f) => [...(f ?? []), j.data!].sort((a, b) => a.family.localeCompare(b.family)));
        setFamily('');
        if (fileRef.current) fileRef.current.value = '';
      }
    } catch {
      setError('Could not add the font.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(f: StoredFont) {
    setError('');
    const res = await fetch(`/api/admin/fonts?file=${encodeURIComponent(f.file)}`, { method: 'DELETE' });
    if (!res.ok) return setError('Could not remove the font.');
    setFonts((all) => (all ?? []).filter((x) => x.file !== f.file));
    // A role that used it goes back to the pairing's font.
    const next = Object.fromEntries(Object.entries(value ?? {}).filter(([, r]) => r?.file !== f.file));
    onChange(Object.keys(next).length ? next : undefined);
  }

  const pick = (role: FontRole, file: string) => {
    const f = fonts?.find((x) => x.file === file);
    const next: Partial<Record<FontRole, FontRef>> = { ...(value ?? {}) };
    if (f) next[role] = { file: f.file, family: f.family, ...(f.variable ? { variable: true } : {}) };
    else delete next[role];
    onChange(Object.keys(next).length ? next : undefined);
  };

  return (
    <div className={styles.own}>
      <p className={styles.ownHead}>Your own fonts</p>
      {fonts && fonts.length > 0 && (
        <>
          <ul className={styles.fontList}>
            {fonts.map((f) => (
              <li key={f.file}>
                <span>
                  {f.family} <small>{f.variable ? 'every weight' : 'one weight'} · {Math.ceil(f.size / 1024)} KB</small>
                </span>
                <button type="button" className={styles.link} onClick={() => remove(f)} aria-label={`Remove the font ${f.family}`}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          {FONT_ROLES.map((r) => (
            <Picker key={r.id} label={r.name} value={value?.[r.id]?.file ?? ''} onChange={file => pick(r.id, file)}
              options={[{ value: '', label: r.id === 'display' || r.id === 'ui' ? 'The pairing’s font' : 'The usual one' },
                ...fonts.map(f => ({ value: f.file, label: f.family }))]} />
          ))}
        </>
      )}
      <div className={styles.fontAdd}>
        <input className={styles.hex} value={family} onChange={(e) => setFamily(e.target.value)} placeholder="Font name, e.g. Caveat" maxLength={40} aria-label="Name of the font to add" style={{ textTransform: 'none' }} />
        <input ref={fileRef} type="file" accept=".woff2,.woff,font/woff2,font/woff" aria-label="Font file (.woff2 or .woff)" />
        <button type="button" className={styles.link} disabled={busy} onClick={add}>
          {busy ? 'Adding…' : 'Add font'}
        </button>
      </div>
      <p className={styles.help}>A .woff2 file is best (.woff works too), up to 2 MB. Use a font you’re allowed to put on a website. Handwriting and Code fonts are for your custom CSS: var(--font-hand), var(--font-mono).</p>
      {error && (
        <p className={styles.note} data-tone="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
