'use client';

import { useRef, useState } from 'react';
import { Check, Trash, X } from '@phosphor-icons/react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PhotoLibrary.module.css';

export interface LibraryPhoto {
  key: string;
  url: string;
  uploaded: string;
  size: number;
  alt: string;
  usedIn: string[];
}

/** Photos picked or uploaded in this tab, not saved yet maybe: never offered for deletion. */
const touched = new Set<string>();
export const markTouched = (url: string) => touched.add(url);

const DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const SIZE = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const kb = (n: number) => (n >= 1_000_000 ? `${SIZE.format(n / 1_000_000)} MB` : `${SIZE.format(Math.max(1, Math.round(n / 1000)))} KB`);

/**
 * "Photos on this site": every photo already uploaded (lib/photo-library.ts), newest first, so one can
 * be used again without uploading it again; it keeps the description it was given on a page. Photos
 * used nowhere can be deleted (the server checks again first). A native modal dialog: focus stays in
 * it and Escape closes it.
 */
export default function PhotoLibrary({ room, current, onPick, disabled }: {
  /** How many may be picked: 1 replaces the photo, more adds to a list. */
  room: number;
  /** Photos already in this field: shown as chosen, never deletable. */
  current: string[];
  onPick: (photos: { url: string; alt: string }[]) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [photos, setPhotos] = useState<LibraryPhoto[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const single = room === 1;

  async function open() {
    setPicked([]);
    setConfirm(null);
    setStatus('');
    setError('');
    ref.current?.showModal();
    try {
      const res = await fetch('/api/admin/photos', { cache: 'no-store' });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { photos: LibraryPhoto[]; more: boolean } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'The photos could not be loaded. Close this and try again.');
      setPhotos(json.data.photos);
      setMore(json.data.more);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The photos could not be loaded. Close this and try again.');
    }
  }

  const close = () => ref.current?.close();

  function choose(p: LibraryPhoto) {
    if (single) {
      markTouched(p.url);
      onPick([{ url: p.url, alt: p.alt }]);
      close();
      return;
    }
    setPicked((x) => (x.includes(p.url) ? x.filter((u) => u !== p.url) : x.length < room ? [...x, p.url] : x));
  }

  function addPicked() {
    const list = (photos ?? []).filter((p) => picked.includes(p.url));
    list.forEach((p) => markTouched(p.url));
    onPick(list.map((p) => ({ url: p.url, alt: p.alt })));
    close();
  }

  async function remove(p: LibraryPhoto) {
    setStatus('Deleting…');
    const res = await fetch('/api/admin/photos', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: p.key }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; usedIn?: string[] };
    setConfirm(null);
    if (res.ok && json.success) {
      setPhotos((x) => (x ?? []).filter((y) => y.key !== p.key));
      setStatus('Photo deleted.');
      // Its buttons are gone with it: keep focus inside the dialog.
      closeRef.current?.focus();
    } else if (json.usedIn) {
      setPhotos((x) => (x ?? []).map((y) => (y.key === p.key ? { ...y, usedIn: json.usedIn! } : y)));
      setStatus(`Not deleted: it is still used (${json.usedIn.join(', ')}). Changes you just made are saved in a moment.`);
    } else setStatus(json.error || 'The photo could not be deleted. Try again.');
  }

  const inField = new Set(current);

  return (
    <>
      <button type="button" className={ui.secondary} onClick={open} disabled={disabled} aria-haspopup="dialog">
        Photos on this site
      </button>
      <dialog ref={ref} className={styles.dialog} aria-labelledby="pl-title" onClose={() => setConfirm(null)}>
        <div className={styles.head}>
          <h2 id="pl-title" className={styles.title}>Photos on this site</h2>
          <button ref={closeRef} type="button" className={styles.iconBtn} onClick={close} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <p className={ui.help}>
          {single ? 'Pick a photo you have uploaded before.' : `Pick up to ${room} photo${room === 1 ? '' : 's'} you have uploaded before.`} A photo used nowhere can be deleted.
        </p>
        <p className={styles.status} aria-live="polite">{status}</p>
        {error && <p className={ui.help} role="alert" style={{ color: 'var(--form-error-text)' }}>{error}</p>}
        {!error && photos === null && <p className={ui.help}>Loading photos…</p>}
        {photos?.length === 0 && <p className={ui.help}>No photos uploaded yet. Use Take photo or Choose to add the first one.</p>}
        {photos && photos.length > 0 && (
          <ul className={styles.grid}>
            {photos.map((p) => {
              const chosen = picked.includes(p.url) || inField.has(p.url);
              const unused = p.usedIn.length === 0 && !inField.has(p.url) && !touched.has(p.url) && !picked.includes(p.url);
              const label = p.alt || `Photo uploaded ${DATE.format(new Date(p.uploaded))}`;
              return (
                <li key={p.key} className={styles.item} data-chosen={chosen || undefined}>
                  <button
                    type="button"
                    className={styles.pick}
                    onClick={() => choose(p)}
                    disabled={inField.has(p.url) || (!single && !picked.includes(p.url) && picked.length >= room)}
                    aria-pressed={single ? undefined : picked.includes(p.url)}
                    aria-label={`${single ? 'Use' : 'Choose'}: ${label}`}
                  >
                    {/* A small fixed-size thumbnail, loaded lazily (the library can hold hundreds). */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url.includes('/api/images/') ? `${p.url}?w=384` : p.url} alt="" width={160} height={160} loading="lazy" decoding="async" />
                    {chosen && (
                      <span className={styles.tick} aria-hidden="true">
                        <Check size={14} weight="bold" />
                      </span>
                    )}
                  </button>
                  <div className={styles.meta}>
                    <span className={styles.where}>{inField.has(p.url) ? 'In this field' : p.usedIn.length ? p.usedIn.join(' · ') : 'Not used anywhere'}</span>
                    <span className={styles.when}>
                      {DATE.format(new Date(p.uploaded))} · {kb(p.size)}
                    </span>
                    {unused &&
                      (confirm === p.key ? (
                        <span className={styles.confirm}>
                          <button type="button" className={ui.danger} onClick={() => remove(p)}>Delete for good</button>
                          <button type="button" className={ui.ghost} onClick={() => setConfirm(null)}>Keep</button>
                        </span>
                      ) : (
                        <button type="button" className={styles.delete} onClick={() => setConfirm(p.key)} aria-label={`Delete: ${label}`}>
                          <Trash size={15} aria-hidden="true" /> Delete
                        </button>
                      ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {more && <p className={ui.help}>Only the newest photos are shown.</p>}
        <div className={styles.actions}>
          {!single && (
            <button type="button" className={ui.primary} onClick={addPicked} disabled={picked.length === 0}>
              {picked.length ? `Add ${picked.length} photo${picked.length === 1 ? '' : 's'}` : 'Add photos'}
            </button>
          )}
          <button type="button" className={ui.ghost} onClick={close}>Cancel</button>
        </div>
      </dialog>
    </>
  );
}
