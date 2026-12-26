'use client';

import Choices from '@/components/admin-ui/Choices';
import { forwardRef, useId, useImperativeHandle, useRef, useState } from 'react';
import { Camera, Check, Trash, UploadSimple, WarningCircle, X } from '@phosphor-icons/react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PhotoLibrary.module.css';
import { usedLine } from './photo-use';
import type { DropEntry } from './photo-request';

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

/** The list as last loaded: reopening shows it at once while the new one loads (the server reads every table, a few seconds). */
let cached: { photos: LibraryPhoto[]; more: boolean } | null = null;

export interface PhotoLibraryHandle {
  /** Open the dialog, as pressing "Photos on this site" does. */
  open: () => void;
}

/** How much of a photo has gone. Nothing until the first part has: a bar that stands at zero looks stuck. */
export function SentBar({ part }: { part?: number }) {
  if (!part) return null;
  return <span className={styles.sent} aria-hidden="true"><i style={{ width: `${Math.round(Math.min(part, 1) * 100)}%` }} /></span>;
}

/** How many placeholder tiles show while the list loads. */
const SKELETONS = 8;

/**
 * "Photos on this site": every photo already uploaded (lib/photo-library.ts), newest first, so one can
 * be used again without uploading it again; it keeps the description it was given on a page. Photos
 * used nowhere can be deleted (the server checks again first). A native modal dialog: focus stays in
 * it and Escape closes it. New photos can be dropped on it (or chosen) without leaving it.
 */
const PhotoLibrary = forwardRef<PhotoLibraryHandle, {
  /** How many may be picked: 1 replaces the photo, more adds to a list. */
  room: number;
  /** Photos already in this field: shown as chosen, never deletable. */
  current: string[];
  onPick: (photos: { url: string; alt: string }[]) => void;
  disabled?: boolean;
  hideTrigger?: boolean;
  /** Upload dropped or chosen files (PhotoPicker's own upload); `report` hears of each. Resolves to how many went through. */
  onFiles?: (files: File[], report: (e: DropEntry) => void) => Promise<number>;
  /** The box was closed while its one photo was still on its way: it is not wanted. */
  onStop?: () => void;
  /** A photo was picked or uploaded here and the dialog has closed. */
  onChosen?: () => void;
}>(function PhotoLibrary({ room, current, onPick, disabled, hideTrigger, onFiles, onStop, onChosen }, handle) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [photos, setPhotos] = useState<LibraryPhoto[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [drops, setDrops] = useState<DropEntry[]>([]);
  const [over, setOver] = useState(false);
  const single = room === 1;
  const coming = single ? drops.find((d) => d.state === 'uploading') : undefined;
  const adding = !!coming;
  /** The photo they chose: it takes the place of the old one here at once. */
  const fresh = single ? drops.find((d) => d.state !== 'error')?.preview : undefined;
  /** Nothing to pick from: the box holds one photo, one button and one way out. */
  const small = single && !photos?.length;

  async function open() {
    setPicked([]);
    setConfirm(null);
    setStatus('');
    setError('');
    setDrops([]);
    setOver(false);
    // The last list shows straight away; the fresh one replaces it.
    setPhotos(cached?.photos ?? null);
    setMore(cached?.more ?? false);
    // Closing returns focus to the button that was focused: make that this field's, not the page behind.
    if (!ref.current?.open) triggerRef.current?.focus({ preventScroll: true });
    if (!ref.current?.open) ref.current?.showModal();
    try {
      const res = await fetch('/api/admin/photos', { cache: 'no-store' });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { photos: LibraryPhoto[]; more: boolean } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'The photos could not be loaded. Close this and try again.');
      cached = json.data;
      setPhotos(json.data.photos);
      setMore(json.data.more);
    } catch (e) {
      // A list already showing stays; with none, say what went wrong.
      if (!cached) setError(e instanceof Error ? e.message : 'The photos could not be loaded. Close this and try again.');
    }
  }
  useImperativeHandle(handle, () => ({ open: () => void open() }));

  const close = () => ref.current?.close();

  function choose(p: LibraryPhoto) {
    if (single) {
      markTouched(p.url);
      onPick([{ url: p.url, alt: p.alt }]);
      close();
      onChosen?.();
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

  /** Photos dropped on the dialog, or chosen with its button: the same upload as "Choose photos" outside. */
  async function take(files: File[]) {
    if (!onFiles || !files.length || disabled) return;
    setDrops([]);
    const sent = await onFiles(files, (e) =>
      setDrops((list) => (list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? { ...x, ...e } : x)) : [...list, e]))
    );
    // One photo for the field: it is in, so close the dialog after a moment to read "Selected".
    if (single && sent > 0) {
      setTimeout(() => {
        close();
        onChosen?.();
      }, 900);
    }
  }
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  async function remove(p: LibraryPhoto) {
    setStatus('Deleting…');
    const res = await fetch('/api/admin/photos', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: p.key }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; usedIn?: string[] };
    setConfirm(null);
    if (res.ok && json.success) {
      cached = null;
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
      {!hideTrigger && <button ref={triggerRef} type="button" className={ui.secondary} onClick={open} disabled={disabled} aria-haspopup="dialog">
        Photos on this site
      </button>}
      <dialog
        ref={ref}
        className={styles.dialog}
        data-small={small || undefined}
        aria-labelledby={titleId}
        onClose={() => {
          if (adding) onStop?.();
          setConfirm(null);
          setOver(false);
        }}
        // A photo let go anywhere on the dialog is taken, never opened as a page (which would leave the editor).
        onDragOver={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.stopPropagation();
          if (onFiles && !disabled) setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          void take(Array.from(e.dataTransfer.files));
        }}
      >
        <div className={styles.head}>
          <h2 id={titleId} className={styles.title}>{single ? (adding ? 'Adding your photo' : 'Choose a photo') : 'Photos on this site'}</h2>
          {/* One photo wanted: one way out, "Cancel" in words below. */}
          {!single && <button ref={closeRef} type="button" className={styles.iconBtn} onClick={close} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>}
        </div>
        {single && (fresh || current[0]) && <div className={styles.now}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a small picture of what is there, or of what is coming */}
          <img src={fresh ?? (current[0].includes('/api/images/') ? `${current[0]}?w=384` : current[0])} alt="" width={96} height={72} />
          <span role="status">{fresh ? (adding ? 'Your new photo is on its way.' : 'Your new photo is there.') : 'This is the photo there now. Choose one to take its place.'}</span>
        </div>}
        {!single && <p className={ui.help}>Pick up to {room} photos you have uploaded before. A photo used nowhere can be deleted.</p>}
        {onFiles && (
          <div className={styles.dropWrap} data-single={single || undefined} data-over={(over && !adding) || undefined}>
            <button type="button" className={styles.drop} data-single={single || undefined} data-over={over || undefined} disabled={disabled} data-working={adding || undefined} onClick={() => fileRef.current?.click()}>
              {/* One photo wanted: one plain button, which says so while the photo is on its way. The device's own chooser offers the camera on a phone. */}
              {adding ? <span>Adding your photo…</span> : <>
                {single ? <Camera size={24} aria-hidden="true" /> : <UploadSimple size={22} aria-hidden="true" />}
                <span className={styles.dropFine}>{single ? 'Choose a photo from this computer' : 'Drop photos here or choose files'}</span>
                <span className={styles.dropTouch}>{single ? 'Choose or take a photo' : 'Choose photos'}</span>
              </>}
            </button>
            {coming ? <SentBar part={coming.part} /> : single && <p className={styles.dropHint}>{over ? 'Let go to use this photo' : 'or drag a photo here'}</p>}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple={!single}
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void take(files);
              }}
            />
            <ul className={styles.drops} aria-live="polite" aria-label="Photos you added">
              {!adding && drops.map((d) => (
                <li key={d.id} className={styles.dropRow} data-state={d.state}>
                  {d.state === 'error' && <WarningCircle size={16} aria-hidden="true" />}
                  {d.state === 'done' && <Check size={16} weight="bold" aria-hidden="true" />}
                  <span className={styles.dropName}>{d.name}</span>
                  <span className={styles.dropState}>
                    {d.state === 'uploading' ? 'Uploading…' : d.state === 'done' ? 'Selected' : d.message}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className={styles.status} aria-live="polite">{status}</p>
        {error && <p className={ui.help} role="alert" style={{ color: 'var(--form-error-text)' }}>{error}</p>}
        {/* One photo wanted: the way to add it is above. A wall of grey squares would only look broken. */}
        {!error && photos === null && single && <p className={`${ui.help} ${styles.looking}`} role="status">Looking for photos you already have…</p>}
        {!error && photos === null && !single && (
          // Placeholders of the tiles to come: the drop area above works while they load.
          <>
            <p className={ui.help} role="status">Loading photos…</p>
            <ul className={styles.grid} aria-hidden="true" data-loading>
              {Array.from({ length: SKELETONS }, (_, i) => (
                <li key={i} className={styles.item}>
                  <span className={styles.skeleton} />
                  <span className={styles.skeletonLine} />
                </li>
              ))}
            </ul>
          </>
        )}
        {photos?.length === 0 && !single && <p className={ui.help}>No photos uploaded yet. Choose one to add the first.</p>}
        {single && photos && photos.length > 0 && <h3 className={styles.again}>Or use one you already have</h3>}
        {photos && photos.length > 0 && (
          <Choices as="ul" noun="photos" className={styles.grid} labels={photos.map(p => p.alt || DATE.format(new Date(p.uploaded)))}>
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
                    disabled={disabled || inField.has(p.url) || (!single && !picked.includes(p.url) && picked.length >= room)}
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
                    <span className={styles.where}>{usedLine(p.usedIn, inField.has(p.url))}</span>
                    <span className={styles.when}>{DATE.format(new Date(p.uploaded))}</span>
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
          </Choices>
        )}
        {more && <p className={ui.help}>Only the newest photos are shown.</p>}
        <div className={styles.actions}>
          {!single && (
            <button type="button" className={ui.primary} onClick={addPicked} disabled={disabled || picked.length === 0}>
              {picked.length ? `Add ${picked.length} photo${picked.length === 1 ? '' : 's'}` : 'Add photos'}
            </button>
          )}
          <button ref={single ? closeRef : undefined} type="button" className={small ? ui.secondary : ui.ghost} onClick={close}>Cancel</button>
        </div>
      </dialog>
    </>
  );
});

export default PhotoLibrary;
