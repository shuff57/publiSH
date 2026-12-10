'use client';

import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, ImagesSquare, X } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { compressImage } from '@/lib/image-compress';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PhotoPicker.module.css';
import PhotoLibrary, { markTouched } from './PhotoLibrary';

interface PhotoPickerProps {
  value: string[];
  onChange: (urls: string[]) => void;
  /** Folder name for uploads, e.g. the piece name. */
  folder: string;
  max?: number;
  /** Single cover photo instead of a list. */
  single?: boolean;
  /**
   * A photo picked from "Photos on this site" with the description it was given on a page; without
   * this, the photo is set through onChange like an upload.
   */
  onLibraryPick?: (url: string, alt: string) => void;
}

type Upload = { id: string; name: string; error?: string };

/**
 * Photos for a piece or a menu cover. "Take photo" opens the phone camera directly; "Choose"
 * opens the photo library. Each photo is shrunk on the phone before upload (lib/image-compress),
 * so uploads are quick on a phone connection.
 */
export default function PhotoPicker({ value, onChange, folder, max = 8, single = false, onLibraryPick }: PhotoPickerProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  // Uploads finish one by one; keep the newest list here so each completion appends to it.
  const latest = useRef(value);
  latest.current = value;

  const room = single ? 1 : Math.max(0, max - value.length);
  const busy = uploads.some((u) => !u.error);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const picked = Array.from(files).slice(0, single ? 1 : room);
    const slug = folder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'piece';

    for (const file of picked) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setUploads((u) => [...u, { id, name: file.name }]);
      try {
        // Older phones without OffscreenCanvas upload the original; the server caps it at 5 MB.
        const small = await compressImage(file).catch(() => file);
        const form = new FormData();
        form.append('file', small);
        form.append('productSlug', slug);
        const res = await fetch('/api/admin/upload', { method: 'POST', body: form });
        const json = (await res.json()) as { success: boolean; data?: { url: string }; error?: string };
        if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'Upload failed');
        markTouched(json.data.url);
        const next = single ? [json.data.url] : [...latest.current, json.data.url];
        latest.current = next;
        onChange(next);
        setUploads((u) => u.filter((x) => x.id !== id));
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Upload failed';
        setUploads((u) => u.map((x) => (x.id === id ? { ...x, error: msg } : x)));
      }
    }
    if (cameraRef.current) cameraRef.current.value = '';
    if (libraryRef.current) libraryRef.current.value = '';
  }

  function move(i: number, by: -1 | 1) {
    const next = [...value];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  }

  return (
    <div className={styles.picker}>
      {(value.length > 0 || uploads.length > 0) && (
        <ul className={single ? styles.single : styles.grid}>
          {value.map((url, i) => (
            <li key={url} className={styles.item}>
              <Photo src={url} alt={`Photo ${i + 1}`} ratio={single ? '16 / 10' : '4 / 5'} sizes="200px" />
              {!single && i === 0 && <span className={styles.cover}>Main photo</span>}
              <div className={styles.tools}>
                {!single && (
                  <>
                    <button type="button" className={styles.tool} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move photo ${i + 1} earlier`}>
                      <ArrowLeft size={16} />
                    </button>
                    <button type="button" className={styles.tool} onClick={() => move(i, 1)} disabled={i === value.length - 1} aria-label={`Move photo ${i + 1} later`}>
                      <ArrowRight size={16} />
                    </button>
                  </>
                )}
                <button type="button" className={styles.tool} onClick={() => onChange(value.filter((u) => u !== url))} aria-label={`Remove photo ${i + 1}`}>
                  <X size={16} />
                </button>
              </div>
            </li>
          ))}
          {uploads.map((u) => (
            <li key={u.id} className={`${styles.item} ${styles.pending}`} data-error={!!u.error}>
              <div className={styles.pendingBox} style={{ aspectRatio: single ? '16 / 10' : '4 / 5' }}>
                {u.error ? (
                  <>
                    <span>{u.error}</span>
                    <button type="button" className={ui.ghost} onClick={() => setUploads((x) => x.filter((y) => y.id !== u.id))}>
                      Dismiss
                    </button>
                  </>
                ) : (
                  <span>Uploading&hellip;</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {room > 0 || single ? (
        <div className={styles.buttons}>
          <button type="button" className={ui.primary} onClick={() => cameraRef.current?.click()} disabled={busy && single}>
            <Camera size={18} aria-hidden="true" /> Take photo
          </button>
          <button type="button" className={ui.secondary} onClick={() => libraryRef.current?.click()} disabled={busy && single}>
            <ImagesSquare size={18} aria-hidden="true" /> Choose{single ? '' : ' photos'}
          </button>
          <PhotoLibrary
            room={single ? 1 : room}
            current={value}
            disabled={busy && single}
            onPick={(picked) => {
              if (single && onLibraryPick && picked[0]) return onLibraryPick(picked[0].url, picked[0].alt);
              const next = single ? picked.slice(0, 1).map((p) => p.url) : [...latest.current, ...picked.map((p) => p.url).filter((u) => !latest.current.includes(u))].slice(0, max);
              latest.current = next;
              onChange(next);
            }}
          />
        </div>
      ) : (
        <p className={ui.help}>That is the most photos a piece can have. Remove one to add another.</p>
      )}

      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => upload(e.target.files)} />
      <input ref={libraryRef} type="file" accept="image/*" multiple={!single} hidden onChange={(e) => upload(e.target.files)} />
    </div>
  );
}
