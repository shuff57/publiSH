'use client';

import Choices from './Choices';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ArrowLeft, ArrowRight, Camera, CaretDown, ImagesSquare, Plus, Trash } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { compressImage } from '@/lib/image-compress';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PhotoPicker.module.css';
import PhotoLibrary, { SentBar, markTouched, type PhotoLibraryHandle } from './PhotoLibrary';
import { FIELD_ATTR, NOT_THROUGH, OPEN_EVENT, PHOTO_MAX_BYTES, URL_ATTR, focusAltBox, plainUploadError, readPicture, refusal, sendForm, sendTwice, tooBig, type DropEntry } from './photo-request';

interface PhotoPickerProps {
  dropRef?: Ref<(files: FileList) => void>;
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
  /** Let a page photo open this picker, and focus its description after selecting a photo. */
  describeAfter?: boolean;
  /** What is chosen here, when it is not a photo: "logo". Nobody takes a picture of one, so the camera button goes. */
  noun?: string;
  /** What belongs with the chosen picture (a logo's size), before "More". */
  children?: React.ReactNode;
  /** One big "Add a photo" button (the product form): the picture shows at once and "Photo added" is said. */
  tile?: { id: string; describedBy?: string };
}

type Upload = { id: string; name: string; error?: string; preview?: string; part?: number };

/** Only image files from a drop; a dropped folder or document is skipped. */
export function imageFiles(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter((file) => file.type.startsWith('image/'));
}

/**
 * Photos for a piece or a menu cover. "Take photo" opens the phone camera directly; "Choose"
 * opens the photo library. Each photo is shrunk on the phone before upload (lib/image-compress),
 * so uploads are quick on a phone connection.
 */
export default function PhotoPicker({ value, onChange, folder, max = 8, single = false, onLibraryPick, dropRef, describeAfter = false, tile, noun = 'photo', children }: PhotoPickerProps) {
  const [added, setAdded] = useState('');
  const [otherSources, setOtherSources] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<PhotoLibraryHandle>(null);
  const uploading = useRef(false);
  /** Stops the photo that is on its way ("Cancel" in the box). */
  const stop = useRef<AbortController | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState<Upload[]>([]);
  // Uploads finish one by one; keep the newest list here so each completion appends to it.
  const latest = useRef(value);
  latest.current = value;

  const room = single ? 1 : Math.max(0, max - value.length);
  const [busy, setBusy] = useState(false);
  const failure = useRef<HTMLDivElement>(null);
  const errorId = uploads.find(u => u.error)?.id;
  useEffect(() => {
    if (!errorId || !failure.current) return;
    const message = failure.current;
    const picture = message.closest('[data-pictures]');
    const panel = picture?.closest('aside');
    const title = panel?.querySelector('h2');
    if (!panel || !title) {
      message.scrollIntoView({ block: 'center' });
      return;
    }
    // Dropping a file can briefly wrap the alert at the old thumbnail width.
    // Measure again when it reflows, without moving the surrounding page.
    const align = () => {
      const bottom = message.getBoundingClientRect().bottom;
      const back = title.previousElementSibling;
      const fits = (element: Element) => bottom - element.getBoundingClientRect().top <= panel.clientHeight - 24;
      const tracker = panel.querySelector('ol[aria-label="Page editing"]');
      const start = tracker && fits(tracker) ? tracker : back && fits(back) ? back : fits(title) ? title : message;
      panel.scrollTop += start.getBoundingClientRect().top - panel.getBoundingClientRect().top - (start === title ? 4 : 12);
    };
    const observer = new ResizeObserver(align);
    observer.observe(message);
    return () => observer.disconnect();
  }, [errorId]);

  // A click on this photo on the page asks for its picker (photo-request.ts requestPhotoOpen).
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !describeAfter) return;
    const open = () => { if (!uploading.current) dialogRef.current?.open(); };
    el.addEventListener(OPEN_EVENT, open);
    return () => el.removeEventListener(OPEN_EVENT, open);
  }, [describeAfter]);

  /** A photo was chosen or uploaded: the cursor goes to its description box, once the dialog has let go of focus. */
  const describe = () => {
    if (describeAfter) setTimeout(() => focusAltBox(rootRef.current), 30);
  };

  /** `report` (the library dialog's drop area) hears of each file: sent, done or refused. Returns how many went through. */
  async function upload(files: FileList | File[] | null, report?: (e: DropEntry) => void): Promise<number> {
    if (!files?.length) return 0;
    const all = Array.from(files);
    const slots = uploading.current ? 0 : single ? 1 : Math.max(0, max - latest.current.length);
    const picked = all.slice(0, slots);
    const slug = folder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'piece';
    let sent = 0;

    for (const file of all.slice(picked.length)) {
      const message = uploading.current ? 'Wait for the current upload to finish' :
        single ? 'Only one photo goes here' : `No room: this holds up to ${max} photos`;
      report?.({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file.name, state: 'error', message });
    }
    if (!picked.length) return 0;
    uploading.current = true;
    setBusy(true);
    setAdded('');
    if (single) {
      setUploads([]);
      setOtherSources(false);
    }
    for (const file of picked) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setUploads((u) => [...u, { id, name: file.name }]);
      report?.({ id, name: file.name, state: 'uploading' });
      let over = false;
      const mine = new AbortController();
      stop.current = mine;
      try {
        if (file.type.startsWith('text/')) throw new Error('This is a text file. Use JPG, PNG or WebP.');
        if (!file.type.startsWith('image/')) throw new Error('Use JPG, PNG or WebP.');
        // Older phones without OffscreenCanvas upload the original; the server caps it at 5 MB.
        const small = await compressImage(file).catch(() => file);
        // Checked after shrinking: a big photo is made small first, a PDF or a still-too-large file stops here.
        const bad = refusal(small) ?? (small.size > PHOTO_MAX_BYTES ? tooBig() : null);
        if (bad) throw new Error(bad);
        // The picture shows at once, and how much of it has gone.
        const now: { preview?: string; part?: number } = {};
        const tell = () => {
          if (over) return;
          setUploads(u => u.map(x => (x.id === id ? { ...x, ...now } : x)));
          report?.({ id, name: file.name, state: 'uploading', ...now });
        };
        if (tile || report) void readPicture(small).then(preview => { now.preview = preview; tell(); });
        const send = () => {
          const form = new FormData();
          form.append('file', small);
          form.append('productSlug', slug);
          return sendForm('/api/admin/upload', form, part => { now.part = part; tell(); }, mine.signal);
        };
        const res = await sendTwice(send, undefined, () => mine.signal.aborted);
        const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: { url: string }; error?: string };
        if (!res.ok || !json.success || !json.data) throw new Error(plainUploadError(json.error || NOT_THROUGH, res.status));
        // Cancelled at the last moment: what was there stays.
        if (mine.signal.aborted) throw new TypeError('Stopped');
        over = true;
        markTouched(json.data.url);
        const next = single ? [json.data.url] : [...latest.current, json.data.url];
        latest.current = next;
        onChange(next);
        setUploads((u) => u.filter((x) => x.id !== id));
        report?.({ id, name: file.name, state: 'done' });
        sent++;
      } catch (e) {
        over = true;
        if (mine.signal.aborted) {
          setUploads((u) => u.filter((x) => x.id !== id));
          continue;
        }
        // A TypeError is the browser's own "Failed to fetch": nothing an owner can act on.
        const msg = e instanceof TypeError ? 'It didn’t get through. Check your internet.' : e instanceof Error ? e.message : NOT_THROUGH;
        setUploads((u) => u.map((x) => (x.id === id ? { ...x, error: msg } : x)));
        report?.({ id, name: file.name, state: 'error', message: msg });
      }
    }
    uploading.current = false;
    setBusy(false);
    if (cameraRef.current) cameraRef.current.value = '';
    if (libraryRef.current) libraryRef.current.value = '';
    // Cancelled: the box closed while the button that opened it could not take the keyboard back. It can now.
    if (stop.current?.signal.aborted) setTimeout(() => {
      if (document.activeElement === document.body) rootRef.current?.querySelector<HTMLElement>('button[aria-haspopup="dialog"]')?.focus({ preventScroll: true });
    }, 0);
    if (sent > 0) setAdded(sent === 1 ? 'Photo added.' : sent + ' photos added.');
    // From the dialog's drop area the dialog closes first, then asks for the description box (onChosen).
    if (sent > 0 && single && !report) describe();
    return sent;
  }

  useImperativeHandle(dropRef, () => files => { void upload(files); });

  function move(i: number, by: -1 | 1) {
    const next = [...value];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  }

  function remove(index: number) {
    if (!window.confirm(`Remove this ${noun} from here? You can choose it again later.`)) return;
    onChange(value.filter((_, i) => i !== index));
    setAdded('');
    if (single) setUploads([]);
  }

  const libraryButton = (
    <button type="button" className={ui.secondary} aria-haspopup="dialog" disabled={busy}
      onClick={() => dialogRef.current?.open()}>
      Photos on this site
    </button>
  );

  const photoLibrary = (
    <PhotoLibrary
      ref={dialogRef}
      hideTrigger
      onFiles={upload}
      onStop={() => stop.current?.abort()}
      onChosen={describe}
      room={single ? 1 : room}
      current={value}
      disabled={busy || !room}
      onPick={(picked) => {
        if (single && picked.length) setUploads([]);
        if (single && onLibraryPick && picked[0]) return onLibraryPick(picked[0].url, picked[0].alt);
        const next = single ? picked.slice(0, 1).map((p) => p.url) : [...latest.current, ...picked.map((p) => p.url).filter((u) => !latest.current.includes(u))].slice(0, max);
        latest.current = next;
        onChange(next);
        if (picked.length) setAdded(picked.length === 1 ? 'Photo added.' : picked.length + ' photos added.');
      }}
    />
  );

  // The product form's one way in. A phone's own chooser already offers the camera.
  const addButton = tile && room > 0 && (
    <button type="button" id={tile.id} aria-describedby={tile.describedBy} className={value.length ? ui.secondary : styles.tile}
      disabled={busy} onClick={() => libraryRef.current?.click()}>
      {value.length ? <>{single ? 'Choose another photo' : <><Plus size={18} aria-hidden /> Add another photo</>}</> : <>
        <Camera size={40} aria-hidden />
        <strong>{dragging ? 'Let go to add it' : 'Add a photo'}</strong>
        {!dragging && <small className={styles.mouseOnly}>You can also drag a photo onto this box</small>}
      </>}
    </button>
  );

  return (
    <div ref={rootRef} className={styles.picker} data-tile={!!tile || undefined} data-noun={noun === 'photo' ? undefined : noun}
      {...(describeAfter && single && value[0] ? { [FIELD_ATTR]: '', [URL_ATTR]: value[0] } : {})}
      data-photo-error={uploads.some(item => item.error) || undefined} data-uploading={busy || undefined} data-dragging={dragging || undefined}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = busy || !room ? 'none' : 'copy';
        setDragging(!busy && room > 0);
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={e => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(false);
        void upload(e.dataTransfer.files);
      }}>
      {photoLibrary}
      {room > 0 && !single && !tile && <p className={`${styles.drop} ${styles.mouseOnly}`}>{dragging ? 'Release to upload' : 'Drop photos here'}</p>}
      <div className={styles.photoTarget}>
      {(value.length > 0 || uploads.length > 0) && (
        <Choices as="ul" noun="selected photos" className={single && !tile ? styles.single : styles.grid} followAdds>
          {value.map((url, i) => (
            <li key={url} className={styles.item}>
              <Photo src={url} alt={`Photo ${i + 1}`} ratio={single ? '16 / 10' : '4 / 5'} sizes="200px" />
              {!single && i === 0 && (!tile || value.length > 1) && <span className={styles.cover}>Main photo</span>}
              {(!single || tile) && <div className={styles.tools}>
                {value.length > 1 && <><button type="button" className={styles.tool} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move photo ${i + 1} earlier`}>
                  <ArrowLeft size={16} />
                </button>
                <button type="button" className={styles.tool} onClick={() => move(i, 1)} disabled={i === value.length - 1} aria-label={`Move photo ${i + 1} later`}>
                  <ArrowRight size={16} />
                </button></>}
                <button type="button" className={styles.tool} data-words="" onClick={() => remove(i)} aria-label={`Remove photo ${i + 1}`}>
                  <Trash size={19} aria-hidden="true" /> <span>Remove</span>
                </button>
              </div>}
            </li>
          ))}
          {uploads.map((u) => (
            <li key={u.id} className={`${styles.item} ${styles.pending}`} data-error={!!u.error}>
              <div ref={u.id === errorId ? failure : undefined} className={styles.pendingBox} style={{ aspectRatio: u.error ? 'auto' : single ? '16 / 10' : '4 / 5' }}>
                {u.error && tile ? (
                  <>
                    <span role="alert"><strong>That photo wasn’t added.</strong> {u.error} {value.length ? (single ? 'Your photo is unchanged. ' : 'Your other photos are still here. ') : ''}Try another photo.</span>
                    <button type="button" className={ui.secondary} onClick={() => setUploads((x) => x.filter((y) => y.id !== u.id))}>OK</button>
                  </>
                ) : u.error ? (
                  <>
                    <span role="alert"><strong>{u.name}</strong> · {u.error}{single && value.length > 0 && ' Your photo is unchanged.'} <span className={styles.retryDrop}>Drop a new photo here.</span></span>
                    <button type="button" className={ui.primary} onClick={() => {
                      setUploads((items) => items.filter(item => item.id !== u.id));
                      libraryRef.current?.click();
                    }}>Choose another photo</button>
                    <button type="button" className={ui.secondary} onClick={() => setUploads((x) => x.filter((y) => y.id !== u.id))}>
                      Dismiss
                    </button>
                  </>
                ) : tile ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element -- the owner's own file, before it has an address */}
                    {u.preview && <img src={u.preview} alt="" className={styles.preview} />}
                    <span role="status" className={u.preview && styles.previewNote}>Adding your photo&hellip;</span>
                    <SentBar part={u.part} />
                  </>
                ) : (
                  <span>Uploading&hellip;</span>
                )}
              </div>
            </li>
          ))}
        </Choices>
      )}

      {single && !tile && !errorId && (dragging ? <small className={styles.singleHint}>Let go to add it</small> : noun !== 'photo' && <small className={`${styles.singleHint} ${styles.mouseOnly}`}>{value.length ? `You can also drag a ${noun} onto this box` : `You can also drag your ${noun} here`}</small>)}
      </div>
      {tile && <p role="status" className={styles.added}>{added && '✓ ' + added}</p>}
      {tile && room > 0 ? (
        <>
          {addButton}
          <button type="button" className={styles.library} aria-haspopup="dialog" disabled={busy} onClick={() => dialogRef.current?.open()}>
            Use a photo already on my site
          </button>
        </>
      ) : room > 0 || single ? (
        <div className={styles.buttons}>
          {!(single && errorId) && <button type="button" className={!errorId && (!value.length || (single && noun === 'photo')) ? ui.primary : ui.secondary} onClick={() => libraryRef.current?.click()} disabled={busy}>
            <ImagesSquare size={18} aria-hidden="true" /> {single ? (noun === 'photo' ? 'Choose a photo' : `Choose ${value.length ? 'another' : 'your'} ${noun}`) : 'Choose photos'}
          </button>}
          {single && errorId && <button type="button" className={ui.secondary} aria-expanded={otherSources} onClick={() => setOtherSources(!otherSources)}>Other photo sources</button>}
          {(!single || !errorId || otherSources) && <>
          {noun === 'photo' && <button type="button" className={`${ui.secondary} ${styles.touchOnly}`} onClick={() => cameraRef.current?.click()} disabled={busy}>
            <Camera size={18} aria-hidden="true" /> Take photo
          </button>}
          {(!single || errorId || !value.length) && libraryButton}
          </>}
        </div>
      ) : (
        <p className={ui.help}>That is the most photos a piece can have. Remove one to add another.</p>
      )}

      {children}
      {single && !tile && !errorId && value.length > 0 && <details className={styles.manage}>
        <summary>{noun === 'photo' ? 'More photo options' : 'More'} <CaretDown size={16} weight="bold" aria-hidden="true" /></summary>
        <div className={styles.manageActions}>
          {libraryButton}
          <button type="button" className={styles.remove} disabled={busy} onClick={() => remove(0)}>
            <Trash size={19} /> Remove {noun}
          </button>
        </div>
      </details>}
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => upload(e.target.files)} />
      <input ref={libraryRef} type="file" accept="image/*" multiple={!single} hidden onChange={(e) => upload(e.target.files)} />
    </div>
  );
}
