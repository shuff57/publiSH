'use client';

// The page editor's own parts: the bar along the top, the buttons for its panels (down the left on a computer, along the
// bottom on a phone) and the short message after a change. Only markup: every action and state is Editor.tsx's, passed in.
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowUUpLeft, ArrowUUpRight, CaretDown, Check, Desktop, DeviceMobile, DotsThree, Eye, Image as Picture, Palette, Plus, Files, Stack, X,
} from '@phosphor-icons/react';
import { startLook } from '@/lib/owner-look';
import { UNPUBLISHED_NOTE } from './editor-shell';
import css from './DesignerShell.module.css';

export interface MoreItem {
  label: string;
  icon?: React.ReactNode;
  onSelect?: () => void;
  href?: string;
  danger?: boolean;
  /** Starts a new group, under this heading. */
  group?: string;
  dialog?: boolean;
}

export interface DesignerBarProps {
  backLabel: string;
  onBack: () => void;
  pageName: string;
  /** Opens the list of pages from the page name. Missing: the name is plain text. */
  openPages?: () => void;
  pagesOpen: boolean;
  /** One short line under the page's name: saved or not, on the site or not. Read aloud as it changes. */
  status: React.ReactNode;
  tone?: 'info' | 'ok' | 'error';
  /** A save is on its way. */
  saving?: boolean;
  retry?: () => void;
  phone: boolean;
  setPhone: (on: boolean) => void;
  /** Looking at the page as a visitor sees it: the tools are put away. */
  previewing: boolean;
  setPreviewing: (on: boolean) => void;
  undo?: () => void;
  redo?: () => void;
  ai?: React.ReactNode;
  publishLabel: string;
  /** All of it is on the site: the button says so. */
  published?: boolean;
  /** Visitors can’t come in yet, so "Published" would sound like they can. `ask`: opening the site is what this button does next. */
  closed?: 'ask' | 'wait';
  /** There is something to publish: the button is filled. */
  canPublish: boolean;
  publishing: boolean;
  publish: () => void;
  more: MoreItem[];
}

export function DesignerBar(p: DesignerBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  // The menu closes on Escape (focus back on its button), on a click outside or in the page, or once something is picked.
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onBlur = () => setMoreOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMoreOpen(false);
      moreRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey);
    moreRef.current?.querySelector<HTMLElement>('[data-more-list] :is(button, a)')?.focus();
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);
  // A save taking a while says to stay; a failed one says so in full. Quick autosaves never move the bar.
  const { saving, undo } = p;
  // On a phone the Undo button goes once nothing is left to undo: the keyboard moves to the page's name, not to nowhere.
  const undoRef = useRef<HTMLButtonElement>(null);
  const undoing = useRef(false);
  const nameRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!undoing.current) return;
    undoing.current = false;
    if (undo) return;
    if (undoRef.current && getComputedStyle(undoRef.current).display === 'none') nameRef.current?.focus();
  }, [undo]);
  // Redo goes with the last thing to do again: the keyboard moves to Undo beside it.
  const { redo } = p;
  const redoing = useRef(false);
  useEffect(() => {
    if (!redoing.current) return;
    redoing.current = false;
    if (!redo) undoRef.current?.focus();
  }, [redo]);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!saving) return;
    const timer = setTimeout(() => setSlow(true), 3500);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [saving]);
  const long = p.tone === 'error' || (!!saving && slow);
  const sizes = (
    <div className={css.sizes} data-sizes="" role="group" aria-label="See it on">
      <button type="button" aria-pressed={!p.phone} onClick={() => p.setPhone(false)}><Desktop size={20} aria-hidden="true" /> Computer</button>
      <button type="button" aria-pressed={p.phone} onClick={() => p.setPhone(true)}><DeviceMobile size={20} aria-hidden="true" /> Phone</button>
    </div>
  );
  const publish = (
    <button type="button" data-publish="" className={css.primary} data-quiet={p.canPublish ? undefined : p.published && p.closed !== 'ask' ? 'over' : true} onClick={p.publish} disabled={p.publishing} aria-haspopup="dialog">
      {p.published && p.closed && p.publishLabel === 'Publish' ? <span>{p.closed === 'ask' ? <>Open my site<small> to everyone</small></> : <>Nothing new<small> to publish</small></>}</span>
        : p.published && p.publishLabel === 'Publish' ? <><Check size={18} weight="bold" aria-hidden="true" /> <span>Published</span></>
        : <span>{p.publishLabel}{p.publishLabel === 'Publish' && <small> to my site</small>}</span>}
    </button>
  );

  if (p.previewing) return (
    <header className={css.bar} data-previewing="">
      <button type="button" className={css.back} onClick={() => p.setPreviewing(false)}><ArrowLeft size={20} aria-hidden="true" /> Back to editing</button>
      <p className={css.previewNote}>This is how your page will look</p>
      {sizes}
      {publish}
    </header>
  );
  return (
    <header className={css.bar}>
      <button type="button" className={css.back} data-word={p.backLabel.length < 6 || undefined} aria-label={p.backLabel} onClick={p.onBack}><ArrowLeft size={20} aria-hidden="true" /> <span>{p.backLabel}</span></button>
      <div className={css.titleBlock}>
        <h1 className={css.pageName} ref={nameRef} tabIndex={-1}>
          {p.openPages ? (
            <button type="button" className={css.titleBtn} aria-label={`${p.pageName}, change to another page`} aria-expanded={p.pagesOpen} onClick={p.openPages}>
              <span>{p.pageName}</span>
              <CaretDown size={16} weight="bold" aria-hidden="true" />
            </button>
          ) : p.pageName}
        </h1>
        <span className={css.status} data-tone={p.tone} data-long={long || undefined} role="status" aria-live="polite" data-designer-status="">{saving && slow ? 'Still saving. Keep this page open.' : p.status}</span>
      </div>
      {p.retry && <button type="button" className={css.primary} onClick={p.retry}>Try saving again</button>}
      {sizes}
      <div className={css.group}>
        <button type="button" className={css.undo} ref={undoRef} onClick={() => { undoing.current = true; p.undo?.(); }} disabled={!p.undo} title="Undo (Ctrl+Z or ⌘Z)"><ArrowUUpLeft size={20} aria-hidden="true" /> <span>Undo</span></button>
        {/* Only once something was undone: until then it is one more thing to wonder about. */}
        {p.redo && <button type="button" className={css.icon} data-redo="" onClick={() => { redoing.current = true; p.redo?.(); }} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><ArrowUUpRight size={20} aria-hidden="true" /></button>}
      </div>
      <div className={css.actions}>
        {p.ai && <span className={css.ai}>{p.ai}</span>}
        <button type="button" className={css.ghost} aria-label="Preview" onClick={() => p.setPreviewing(true)}><Eye size={20} aria-hidden="true" /> <span>Preview</span><span data-short="">See it</span></button>
        {publish}
        <div className={css.more} data-more="" ref={moreRef}>
          <button type="button" className={css.icon} aria-expanded={moreOpen} aria-controls="designer-more" aria-label="More" title="More" onClick={() => setMoreOpen((o) => !o)}>
            <DotsThree size={24} weight="bold" aria-hidden="true" />
          </button>
          {moreOpen && (
            <div id="designer-more" className={css.moreList} data-more-list="">
              {p.more.map((m) => {
                const pick = () => {
                  setMoreOpen(false);
                  m.onSelect?.();
                };
                return (
                  <div key={m.label} className={m.group ? css.moreGroup : undefined}>
                    {m.group && <span>{m.group}</span>}
                    {m.href
                      ? <a href={m.href} onClick={() => { startLook({ href: window.location.pathname, to: 'editing' }); pick(); }}>{m.icon} {m.label}</a>
                      : <button type="button" data-danger={m.danger || undefined} aria-haspopup={m.dialog ? 'dialog' : undefined} onClick={pick}>{m.icon} {m.label}</button>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export type RailItem = { id: string; label: string; icon?: React.ReactNode; dot?: boolean };

/** The buttons that open the editor's panels. Choosing the open one closes it. */
export function DesignerRail({ items, pressed, choose }: { items: RailItem[]; pressed: (id: string) => boolean; choose: (id: string) => void }) {
  const icons: Record<string, React.ReactNode> = {
    add: <Plus size={24} aria-hidden="true" />,
    sections: <Stack size={24} aria-hidden="true" />,
    looks: <Palette size={24} aria-hidden="true" />,
    style: <Palette size={24} aria-hidden="true" />,
    logo: <Picture size={24} aria-hidden="true" />,
    pages: <Files size={24} aria-hidden="true" />,
  };
  return (
    <nav className={css.rail} aria-label="Change your page">
      {items.map((r) => (
        <button key={r.id} type="button" data-rail={r.id} className={css.railBtn} aria-pressed={pressed(r.id)} onClick={() => choose(r.id)}>
          {icons[r.id] ?? r.icon}
          <span>{r.label}</span>
          {r.dot && <i className={css.dot}><span className="sr-only">{UNPUBLISHED_NOTE}</span></i>}
        </button>
      ))}
    </nav>
  );
}

/** What just happened, with a way back: "Section deleted. Undo". Goes by itself. */
export function EditorToast({ text, undo, next, close }: { text: string; undo?: () => void; next?: { label: string; run: () => void }; close: () => void }) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => closeRef.current(), 8000);
    return () => clearTimeout(t);
  }, [held, text]);
  return (
    <div className={css.toast} role="status" data-toast="" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span>{text}</span>
      {next && <button type="button" onClick={() => { next.run(); close(); }}>{next.label}</button>}
      {undo && <button type="button" onClick={() => { undo(); close(); }}><ArrowUUpLeft size={18} aria-hidden="true" /> Undo</button>}
      <button type="button" className={css.toastClose} onClick={close} aria-label="Close this message"><X size={18} aria-hidden="true" /></button>
    </div>
  );
}
