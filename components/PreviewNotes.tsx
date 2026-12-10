'use client';

// Notes on previews (lib/preview-notes.ts): the client, signed in with their preview login, presses
// "Leave a note", clicks any part of a page and writes what should change. On a computer the note box opens
// beside the part; on a phone it is a sheet from the bottom. Their notes are listed with "Done" and the date
// once the owner marks them done. Visitors see nothing (the tag shows only to a signed-in admin, and only
// while the site answers that notes are open: a preview by the board's own word).
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { NOTE_MAX, type PreviewNote } from '@/lib/preview-notes';
import { anchorOf, describePart, findAnchor, pickPart } from '@/lib/note-target';
import styles from './PreviewNotes.module.css';

type Mode = 'off' | 'pick' | 'write';
type Picked = { el: Element | null; place: string; anchor: string };

const PHONE = '(max-width: 640px)';
const SHOW_KEY = 'preview-note-show';
const isPhone = () => typeof window !== 'undefined' && window.matchMedia(PHONE).matches;
const day = (at: string) => {
  const d = new Date(`${at.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) : at;
};
const ours = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-notes-ui]');

function Box({ rect, kind }: { rect: DOMRect | null; kind: 'hover' | 'picked' | 'show' }) {
  if (!rect) return null;
  return <div aria-hidden="true" className={styles.box} data-kind={kind} style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8 }} />;
}

export default function PreviewNotes() {
  const { data: session, status } = useSession();
  const admin = status === 'authenticated' && session?.user?.role === 'admin';
  const pathname = usePathname() ?? '/';
  const inAdmin = pathname.startsWith('/admin') || pathname.startsWith('/builder');

  // null: not asked yet, or notes are not open here (then nothing shows).
  const [notes, setNotes] = useState<PreviewNote[] | null>(null);
  const [mode, setMode] = useState<Mode>('off');
  const [hover, setHover] = useState<DOMRect | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pickedRect, setPickedRect] = useState<DOMRect | null>(null);
  const [shown, setShown] = useState<DOMRect | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ kind: 'ok' | 'alert'; text: string } | null>(null);
  const list = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [phone, setPhone] = useState(false);

  useEffect(() => {
    const m = window.matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/preview-notes', { cache: 'no-store' });
      if (!res.ok) return setNotes(null);
      const body = (await res.json()) as { notes?: PreviewNote[] };
      setNotes(Array.isArray(body.notes) ? body.notes : []);
    } catch {
      setNotes(null);
    }
  }, []);

  useEffect(() => {
    if (admin && !inAdmin) load();
  }, [admin, inAdmin, load]);

  // "Show me" from another page: highlight the part once this page has rendered.
  useEffect(() => {
    if (notes === null) return;
    let anchor = '';
    try {
      anchor = sessionStorage.getItem(SHOW_KEY) ?? '';
      sessionStorage.removeItem(SHOW_KEY);
    } catch {}
    if (anchor) showAnchor(anchor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes === null, pathname]);

  const stop = useCallback(() => {
    setMode('off');
    setHover(null);
    setPicked(null);
    setPickedRect(null);
    setText('');
  }, []);

  // Picking: the page's own clicks are held (no link is followed, no button pressed) and the part under the
  // pointer is outlined. Capture on window, so this runs before PreviewGuard's and Next's own handlers.
  useEffect(() => {
    if (mode !== 'pick') return;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || ours(e.target)) return setHover(null);
      const part = e.target instanceof Element ? pickPart(e.target) : null;
      setHover(part ? part.getBoundingClientRect() : null);
    };
    const click = (e: MouseEvent) => {
      if (ours(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      const part = e.target instanceof Element ? pickPart(e.target) : null;
      if (!part) return;
      setHover(null);
      setPicked({ el: part, place: describePart(part), anchor: anchorOf(part) });
      setPickedRect(part.getBoundingClientRect());
      setMode('write');
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && stop();
    window.addEventListener('pointermove', move, true);
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key);
    };
  }, [mode, stop]);

  // Writing: the picked part keeps its outline as the page scrolls; Esc goes back to picking.
  useEffect(() => {
    if (mode !== 'write') return;
    const follow = () => picked?.el && setPickedRect(picked.el.getBoundingClientRect());
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPicked(null);
        setPickedRect(null);
        setMode('pick');
      }
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    window.addEventListener('keydown', key);
    area.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      window.removeEventListener('keydown', key);
    };
  }, [mode, picked]);

  // A leaving page or a closed mode takes its outlines with it.
  useEffect(() => stop, [pathname, stop]);

  if (!admin || inAdmin || notes === null) return null;

  const open = notes.filter((n) => !n.doneAt);

  function showAnchor(anchor: string) {
    const el = findAnchor(document, anchor);
    if (!el) return setSaid({ kind: 'alert', text: 'That part isn’t on this page any more, or it looks different on this screen.' });
    el.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    window.setTimeout(() => setShown(el.getBoundingClientRect()), 350);
    window.setTimeout(() => setShown(null), 2600);
  }

  async function post(body: Record<string, unknown>): Promise<Response | null> {
    try {
      return await fetch('/api/preview-notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      return null;
    }
  }

  async function save(whole = false) {
    const body = text.trim();
    if (!body) return area.current?.focus();
    setBusy(true);
    // On a preview with two homes (lib/preview-home.ts), say which home the note is on.
    const other = pathname === '/' ? document.querySelector('[data-preview-home]')?.getAttribute('data-preview-home') : null;
    const part = whole ? 'The whole page' : picked?.place;
    // First, so the server's length cut never drops it.
    const place = other ? `${other} home: ${part ?? 'somewhere on the page'}` : part;
    const res = await post({ action: 'add', path: pathname, place, anchor: whole ? '' : picked?.anchor, screen: isPhone() ? 'phone' : 'desktop', body });
    setBusy(false);
    if (!res?.ok) {
      const why = res ? ((await res.json().catch(() => ({}))) as { error?: string }).error : '';
      return setSaid({ kind: 'alert', text: why === 'full' ? 'That’s a lot of notes at once. Wait a little and try again.' : 'Your note couldn’t be saved just now. Try again.' });
    }
    const got = (await res.json().catch(() => ({}))) as { notes?: PreviewNote[] };
    if (Array.isArray(got.notes)) setNotes(got.notes);
    setSaid({ kind: 'ok', text: 'Note saved. Click another part, or press Done.' });
    setPicked(null);
    setPickedRect(null);
    setText('');
    setMode('pick');
  }

  async function takeBack(id: number) {
    const res = await post({ action: 'remove', id });
    if (res?.ok) setNotes((n) => (n ? n.filter((x) => x.id !== id) : n));
    else setSaid({ kind: 'alert', text: 'That note couldn’t be taken back. It may already be done.' });
  }

  function goTo(n: PreviewNote) {
    list.current?.close();
    if (n.path === pathname) return showAnchor(n.anchor);
    try {
      sessionStorage.setItem(SHOW_KEY, n.anchor);
    } catch {}
    location.assign(n.path);
  }

  // Where the note box sits on a computer: under the part when there is room, else above it.
  const boxStyle = (() => {
    if (phone || !pickedRect) return undefined;
    const w = Math.min(360, window.innerWidth - 32);
    const left = Math.max(16, Math.min(pickedRect.left, window.innerWidth - w - 16));
    const below = pickedRect.bottom + 12;
    return below + 260 < window.innerHeight ? { left, top: below, width: w } : { left, top: Math.max(16, pickedRect.top - 272), width: w };
  })();

  return (
    <>
      {mode === 'off' ? (
        <button type="button" className={`${styles.tag} ${styles.leave}`} data-notes-ui onClick={() => { setSaid(null); setMode('pick'); }}>
          Leave a note{open.length ? ` · ${open.length}` : ''}
        </button>
      ) : (
        <div className={styles.bar} data-notes-ui role="region" aria-label="Leaving notes">
          <p className={styles.barText} role="status">
            {said?.kind === 'ok' ? said.text : mode === 'pick' ? (phone ? 'Tap any part of the page to leave a note.' : 'Click any part of the page to leave a note.') : 'Write your note.'}
          </p>
          <div className={styles.barTools}>
            <button type="button" className={styles.barBtn} onClick={() => { setPicked({ el: null, place: 'The whole page', anchor: '' }); setPickedRect(null); setMode('write'); }}>
              Whole page
            </button>
            <button type="button" className={styles.barBtn} onClick={() => list.current?.showModal()}>
              Your notes{notes.length ? ` (${notes.length})` : ''}
            </button>
            <button type="button" className={`${styles.barBtn} ${styles.barDone}`} onClick={stop}>
              Done
            </button>
          </div>
        </div>
      )}

      {/* A fixed rule, never built from page text: the page's parts show a crosshair while picking. */}
      {mode === 'pick' && <style>{'main *, header *, footer * { cursor: crosshair !important; }'}</style>}
      {mode === 'pick' && <Box rect={hover} kind="hover" />}
      {mode === 'write' && <Box rect={pickedRect} kind="picked" />}
      <Box rect={shown} kind="show" />

      {mode === 'write' && picked && (
        <form
          className={phone || !boxStyle ? styles.sheet : styles.pop}
          style={boxStyle}
          data-notes-ui
          aria-label="Your note"
          onSubmit={(e) => {
            e.preventDefault();
            save(!picked.el);
          }}
        >
          <p className={styles.place}>{picked.place}</p>
          <label htmlFor="preview-note-text" className={styles.label}>What should change?</label>
          <textarea
            id="preview-note-text"
            ref={area}
            className={styles.area}
            rows={phone ? 3 : 4}
            maxLength={NOTE_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                save(!picked.el);
              }
            }}
            placeholder="Wrong photo, make this bigger, change these words to…"
          />
          {said?.kind === 'alert' && <p className={styles.error} role="alert">{said.text}</p>}
          <div className={styles.actions}>
            <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save note'}</button>
            <button type="button" className="btn-outline" onClick={() => { setPicked(null); setPickedRect(null); setSaid(null); setMode('pick'); }}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {said?.kind === 'alert' && mode !== 'write' && (
        <p className={styles.toast} data-notes-ui role="alert">
          {said.text} <button type="button" className={styles.link} onClick={() => setSaid(null)}>OK</button>
        </p>
      )}

      <dialog ref={list} className={styles.list} data-notes-ui aria-labelledby="preview-notes-title" onClick={(e) => e.target === list.current && list.current?.close()}>
        <div className={styles.listBody}>
          <h2 id="preview-notes-title" className={styles.listTitle}>Your notes</h2>
          {notes.length === 0 ? (
            <p className={styles.empty}>No notes yet. Press Leave a note, then click any part of a page.</p>
          ) : (
            <ol className={styles.items}>
              {notes.map((n) => (
                <li key={n.id} className={styles.item} data-done={n.doneAt ? '' : undefined}>
                  <p className={styles.place}>
                    {n.place} · {n.path === '/' ? 'Home page' : n.path}
                  </p>
                  <p className={styles.itemBody}>{n.body}</p>
                  <p className={styles.itemMeta}>
                    {n.doneAt ? <span className={styles.done}>✓ Done {day(n.doneAt)}</span> : <span>Left {day(n.createdAt)}</span>}
                    {n.anchor && (
                      <button type="button" className={styles.link} onClick={() => goTo(n)}>Show me</button>
                    )}
                    {!n.doneAt && (
                      <button type="button" className={styles.link} onClick={() => takeBack(n.id)}>Take back</button>
                    )}
                  </p>
                </li>
              ))}
            </ol>
          )}
          <form method="dialog">
            <button className="btn" autoFocus>Close</button>
          </form>
        </div>
      </dialog>
    </>
  );
}
