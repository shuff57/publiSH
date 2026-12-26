'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { measureSection } from './measure-section';
import type { Measured } from '@/lib/builder/canvas-from';
import { createPortal, flushSync } from 'react-dom';
import { ArrowDown, ArrowUp, CalendarBlank, Copy, DotsSixVertical, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { moveBefore, moveListItem } from '@/lib/builder/ops';
import { textSizeOptions } from '@/lib/builder/layout';
import { applyAdjust, forArranging, type AdjustChange } from '@/lib/builder/adjust';
import Arrange, { holdable, type ArrangeCommand, type ArrangeMessage } from './Arrange';
import type { PageDoc, PageLogo, Section } from '@/lib/builder/types';
import { setPreviewLogo } from '@/lib/preview-logo';
import { isShowing, showLabel } from '@/lib/builder/when';
import { isCopyKey } from './copy-key';
import { photoFor, photoKey, pictureUnder } from '@/components/admin-ui/photo-request';
import { useSiteMinute } from './useSiteMinute';
import { EditContext, CanvasEditContext, type EditApi } from './EditContext';
import ScenePhotoStatus from './ScenePhotoStatus';
import styles from './Canvas.module.css';

/** Messages between the editor (parent window) and this preview (inside its iframe). */
export type CanvasMode = 'simple' | 'guided' | 'full' | 'preview';
type Insertion = { index: number; label: string; quick: { key: string; label: string }[] };
export type ToCanvas =
  | { type: 'mode'; mode: CanvasMode }
  /** "Move & resize" on or off (the Designer view), and what its panel asks of the selected block. */
  | { type: 'arrange'; on: boolean }
  /** The page editor's short section bar (Up, Down, Edit, Copy, Delete) instead of the grips and the longer bar. */
  | { type: 'easy'; on: boolean; /** Sections that must stay (the page's own part): no Delete. */ fixed: string[]; /** No Copy: that part, or one a page has only once. */ single: string[] }
  /** What the editor shows around the page: the words that can be changed, and a message along the bottom of a phone. */
  | { type: 'around'; words: boolean; message: boolean; /** The whole site's colors or logo are open, not one part. */ plain: boolean;
      /** The first steps are open: "touch" while they are about a photo or words (no buttons for the whole part), "add" while they
       *  are about parts. In both, no "Add a part here". */ calm: 'touch' | 'add' | null }
  | { type: 'arrangeCommand'; command: ArrangeCommand }
  /** "Turn into a free canvas": where is everything on this section drawn now? */
  | { type: 'measure'; id: string }
  | { type: 'sectionTools'; preview: string | null; undoId: string | null; moveResult: string | null; typingUndo: boolean }
  /** `ack`: the last block change from here that the editor has taken in. */
  | { type: 'doc'; doc: PageDoc; ack?: number }
  | { type: 'undoMovingSection'; id: string }
  /** The editor started listening after this preview said ready: say it again. */
  | { type: 'hello' }
  | { type: 'insertion'; gap: Insertion | null }
  /** A site look the draft carries (PageDoc.look), as CSS; LiveCss applies it. Empty: the saved look. */
  | { type: 'css'; css: string }
  /** The sections with words whose size can be picked, and the size each has now. */
  | { type: 'textSizes'; sizes: Record<string, string> }
  /** The logo at the top of the page, as the draft has it (PageDoc.logo). */
  | { type: 'logo'; logo: PageLogo | null }
  | { type: 'select'; id: string | null; scroll?: boolean }
  /** How much the editor shrinks this preview to fit (1: not at all): the section tab is drawn back at its full size. */
  | { type: 'zoom'; scale: number }
  /** A new section dragged in from the editor's Insert tiles: the pointer, in this page's own pixels. */
  | { type: 'insertDrag'; phase: 'move' | 'out' | 'drop' | 'cancel'; x?: number; y?: number };
export type FromCanvas =
  | { type: 'ready' }
  | { type: 'measured'; id: string; measured: Measured | null }
  | ArrangeMessage
  | { type: 'preview' }
  | { type: 'finishedTyping'; id: string }
  | { type: 'typing'; active: boolean }
  /** Picked on the page, beside the words being typed. */
  | { type: 'textSize'; id: string; size: string }
  | { type: 'resizing'; active: boolean }
  | { type: 'moving'; id: string | null }
  | { type: 'undoMove'; id: string }
  | { type: 'undoTyping'; id: string }
  | { type: 'insertionMenu'; action: 'more' | 'cancel' }
  | { type: 'select'; id: string }
  | { type: 'edit'; id: string; path: string; value: string; separateUndo?: boolean; undoGroup?: string }
  /** Section `id` dragged (or stepped) to just before `before`; null is the end of the page. */
  | { type: 'move'; id: string; before: string | null }
  /** An item of section `id`'s list `key` dragged from one place to another. */
  | { type: 'moveItem'; id: string; key: string; from: number; to: number }
  /** One more item at the end of section `id`'s list `key`. */
  | { type: 'addItem'; id: string; key: string; values?: Record<string, string> }
  /** The + between sections: add a new section just before `before` (null: the end). */
  | { type: 'quickAdd'; key: string }
  | { type: 'addAt'; before: string | null }
  /** The short section bar: open this section's settings, or take the section away. */
  | { type: 'section'; id: string; act: 'edit' | 'delete' | 'copy' }
  /** The site's own top was pressed: its logo, or a link of its menu. */
  | { type: 'site'; part: 'logo' | 'menu' }
  /** Where a section dragged in from the Insert tiles was let go; null `before` is the end. */
  | { type: 'insertAt'; before: string | null }
  | { type: 'insertCancelled' }
  | { type: 'dropHint'; text: string }
  /** A link of the site's menu (`nav`, e.g. "header") dragged from one place to another. */
  | { type: 'navMove'; nav: string; from: number; to: number }
  /** A photo on the page was clicked (or Enter on it): the editor opens that photo's picker in the panel. */
  | { type: 'photo'; id: string; url: string; nth: number };

const { post, hold } = holdable<FromCanvas>((msg) => window.parent?.postMessage(msg, window.location.origin));

/**
 * Pressing on these does what they do (type, play, open); it never starts a drag of the section.
 * Links are not here: they do not go anywhere in the preview, so a photo tile or a card drags too.
 */
const NO_DRAG = 'button, input, select, textarea, label, summary, video, iframe, [contenteditable], [role="textbox"], [tabindex], [data-no-drag]';
/** Pressing on these does something of its own, so it is never taken for a click on a photo beneath them. */
const OWN_CLICK = 'a, button, input, select, textarea, label, summary, [contenteditable], [role="textbox"], [data-bar], [data-no-drag]';
/** How far the pointer must move before a press becomes a drag, so a click still just selects. */
const THRESHOLD = 5;

const noSubscribe = () => () => {};

function subscribeCanvasFocus(refresh: () => void) {
  window.addEventListener('focus', refresh);
  window.addEventListener('blur', refresh);
  return () => {
    window.removeEventListener('focus', refresh);
    window.removeEventListener('blur', refresh);
  };
}

const smooth = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

interface Drag {
  /** section: a whole section; item: a photo, column or question inside one; new: from the Insert tiles. */
  kind: 'section' | 'item' | 'new' | 'nav';
  /** The section (for an item: the section it is in). */
  id: string;
  /** For an item: its list and its place in it. For a menu link: the menu ("header") and its place. */
  key?: string;
  index?: number;
  /** For an item: true when its list runs across in rows (drop by x), false when it is a stack. */
  across?: boolean;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  /** Where it would land: before the k-th visible section (k = count: the end), or for an item the
   *  list place it would go before. -1: nowhere new. */
  target: number;
  hint?: string;
  /** The pointer is outside the page (a drag from the Insert tiles). */
  out?: boolean;
  raf: number;
}

/**
 * The editor's live preview: the real page, rendered by the site's own section components, inside
 * an iframe so phone and desktop widths behave exactly as they will for visitors. Clicking a
 * section selects it; clicking text lets the owner type. Each section has a small bar (its name,
 * a grip and up/down buttons): drag the grip, or any empty part of the section, to move it.
 * Links do not navigate here.
 */
export default function Canvas({
  initialDoc,
  labelOf,
  timeZone = 'UTC',
  children,
}: {
  initialDoc: PageDoc;
  labelOf: (s: Section) => string;
  /** The site's clock, for sections shown between dates (lib/builder/when.ts). */
  timeZone?: string;
  children: (doc: PageDoc, wrap: (s: Section, node: React.ReactNode) => React.ReactNode, editing: boolean) => React.ReactNode;
}) {
  // Wait for the editor's draft before accepting edits to the server-rendered page.
  const [synced, setSynced] = useState(false);
  // Until the parent identifies an editing mode, render the visitor view.
  const [mode, setMode] = useState<CanvasMode>('preview');
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  // Keep editable nodes mounted so the first click in the preview places the caret.
  const focused = useSyncExternalStore(subscribeCanvasFocus, () => document.hasFocus(), () => false);
  const quiet = mode === 'guided' && !focused;
  const [doc, setDoc] = useState(initialDoc);
  const [arrange, setArrange] = useState(false);
  const [easy, setEasy] = useState(false);
  const [fixed, setFixed] = useState<string[]>([]);
  const [single, setSingle] = useState<string[]>([]);
  const easyRef = useRef(easy);
  useEffect(() => {
    easyRef.current = easy;
  }, [easy]);
  const arrangeCommand = useRef<((c: ArrangeCommand) => void) | null>(null);
  /** The last block change sent to the editor: an older page coming back from it must not undo newer ones here. */
  const sent = useRef({ seq: 0, at: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  /** The section whose words are being typed. */
  const [typingIn, setTypingIn] = useState<string | null>(null);
  const [tools, setTools] = useState<Extract<ToCanvas, { type: 'sectionTools' }> | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  useEffect(() => {
    post({ type: 'moving', id: moving });
  }, [moving]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [gap, setGap] = useState<Insertion | null>(null);
  const choosing = !!gap?.quick.length;
  useEffect(() => {
    if (!choosing) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        post({ type: 'insertionMenu', action: 'cancel' });
      }
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [choosing]);
  const [said, setSaid] = useState('');
  // The newest page, for handlers: also set straight away by a move, before React re-renders.
  const docRef = useRef(doc);
  const arrangingRef = useRef(false);
  const arranging = arrange && mode === 'full';
  useEffect(() => {
    arrangingRef.current = arranging;
  }, [arranging]);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  const drag = useRef<Drag | null>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const insertDragRef = useRef<((m: Extract<ToCanvas, { type: 'insertDrag' }>) => void) | null>(null);
  const chipRef = useRef<HTMLDivElement>(null);
  /** After a step with the up/down buttons or keys, the control to give focus back to. */
  const refocus = useRef<{ id: string; which: 'grip' | 'up' | 'down' } | null>(null);
  /** When the last drag ended: the click that follows a drag of a photo is not a click on it. */
  const dragEndedAt = useRef(0);

  // The drop line is drawn into <body>, which exists only in the browser.
  const portal = useSyncExternalStore(noSubscribe, () => true, () => false);

  const visible = useMemo(() => doc.sections.filter((s) => !s.hidden), [doc]);

  /** A block moved or resized: drawn here at once, then saved by the editor the same way. */
  const commitAdjust = useCallback((change: AdjustChange, key?: string) => {
    const next = applyAdjust(docRef.current, change);
    if (next === docRef.current) return;
    docRef.current = next;
    // Drawn before anything is measured again.
    flushSync(() => setDoc(next));
    sent.current = { seq: sent.current.seq + 1, at: Date.now() };
    post({ type: 'adjust', change, key, seq: sent.current.seq });
  }, []);

  /** Moves a section here at once (no flash of the old order) and tells the editor. */
  const move = useCallback(
    (id: string, before: string | null) => {
      const cur = docRef.current;
      const next = moveBefore(cur, id, before);
      if (next === cur) return;
      docRef.current = next;
      setDoc(next);
      post({ type: 'move', id, before });
      const vis = next.sections.filter((s) => !s.hidden);
      const at = vis.findIndex((s) => s.id === id);
      const s = vis[at];
      if (s) setSaid(`${labelOf(s)} moved to place ${at + 1} of ${vis.length}.`);
    },
    [labelOf]
  );

  /** One place up or down among the sections visitors see. */
  const step = useCallback(
    (id: string, dir: -1 | 1) => {
      const cur = docRef.current;
      const vis = cur.sections.filter((s) => !s.hidden);
      const i = vis.findIndex((s) => s.id === id);
      if (i < 0) return;
      if (dir < 0) {
        if (i > 0) move(id, vis[i - 1].id);
        return;
      }
      if (i >= vis.length - 1) return;
      // Just after the next visible section: before whatever follows it (hidden or not).
      const all = cur.sections;
      const after = all[all.findIndex((s) => s.id === vis[i + 1].id) + 1];
      move(id, after ? after.id : null);
    },
    [move]
  );

  /** Moves an item inside a section here at once and tells the editor. */
  const moveItem = useCallback((id: string, key: string, from: number, to: number) => {
    const cur = docRef.current;
    const next = moveListItem(cur, id, key, from, to);
    if (next === cur) return;
    docRef.current = next;
    setDoc(next);
    post({ type: 'moveItem', id, key, from, to });
    setSaid(`Moved to place ${to + 1}.`);
  }, []);

  // ── Dragging ──
  const stopDrag = useCallback((drop: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.raf);
    document.documentElement.classList.remove(styles.dragging);
    if (lineRef.current) lineRef.current.hidden = true;
    if (chipRef.current) chipRef.current.hidden = true;
    if (!d.active) return;
    dragEndedAt.current = performance.now();
    post({ type: 'dropHint', text: '' });
    setDragging(null);
    document.querySelector('[data-item-drag]')?.removeAttribute('data-item-drag');
    if (d.kind === 'new') {
      const ok = drop && !d.out && d.target >= 0;
      const vis = docRef.current.sections.filter((s) => !s.hidden);
      post(ok ? { type: 'insertAt', before: d.target < vis.length ? vis[d.target].id : null } : { type: 'insertCancelled' });
      return;
    }
    // The click that ends a drag must not also select or type.
    const swallow = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 60);
    if (!drop || d.target < 0) return;
    if (d.kind === 'item') {
      moveItem(d.id, d.key!, d.index!, d.target > d.index! ? d.target - 1 : d.target);
      return;
    }
    if (d.kind === 'nav') {
      const to = d.target > d.index! ? d.target - 1 : d.target;
      window.dispatchEvent(new CustomEvent('builder:nav-move', { detail: { nav: d.key, from: d.index, to } }));
      post({ type: 'navMove', nav: d.key!, from: d.index!, to });
      setSaid(`Menu link moved to place ${to + 1}.`);
      return;
    }
    const vis = docRef.current.sections.filter((s) => !s.hidden);
    move(d.id, d.target < vis.length ? vis[d.target].id : null);
  }, [move, moveItem]);

  const beginDrag = useCallback(
    (id: string, e: React.PointerEvent<HTMLElement>, item?: { key: string; index: number }) => {
      if (e.button !== 0 || drag.current) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Capture is a nicety: moves still arrive while the pointer stays over the page.
      }
      drag.current = {
        kind: item ? 'item' : 'section',
        id,
        key: item?.key,
        index: item?.index,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        target: -1,
        raf: 0,
      };
    },
    []
  );

  useEffect(() => {
    /** Where the pointer would drop the section, and the line that shows it. Runs every frame. */
    function frame() {
      const d = drag.current;
      if (!d || !d.active) return;
      // Near the top or bottom of the preview, the page scrolls (faster nearer the edge).
      const zone = Math.max(48, window.innerHeight * 0.12);
      const speed = (into: number) => Math.ceil(Math.min(1.5, into / zone) * 24);
      // On its way over from a panel beside the page, nothing scrolls yet.
      if (d.kind !== 'nav' && !d.out && d.x >= 0 && d.x <= window.innerWidth) {
        if (d.y < zone) window.scrollBy(0, -speed(zone - d.y));
        else if (d.y > window.innerHeight - zone) window.scrollBy(0, speed(d.y - (window.innerHeight - zone)));
      }

      const line = lineRef.current;
      const place = d.kind === 'item' || d.kind === 'nav' ? itemTarget(d) : sectionTarget(d);
      if (d.target !== (place?.target ?? -1) || d.hint === undefined) {
        const next = place && (d.kind === 'new' || d.kind === 'section')
          ? docRef.current.sections.filter(section => !section.hidden)[place.target] : null;
        d.hint = !place ? '' : place.hint ?? (next ? `Drop before “${labelOf(next)}”` : 'Drop at the end');
        post({ type: 'dropHint', text: d.hint });
      }
      d.target = place ? place.target : -1;
      if (line) {
        line.hidden = !place;
        if (place) {
          line.style.width = `${Math.round(place.w)}px`;
          line.style.height = `${Math.round(place.h)}px`;
          line.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)`;
          line.dataset.destination = d.hint;
          line.dataset.label = d.hint + ' · Esc to cancel';
          line.dataset.vertical = String(place.h > place.w);
          line.dataset.right = String(d.kind === 'item' && d.x < innerWidth / 2);
          line.dataset.below = String(place.y < 125 || (d.y < place.y && place.y < innerHeight - 100));
        }
      }
      if (chipRef.current && d.kind !== 'new') {
        const chip = chipRef.current;
        // While moving cards, reuse the space above the titles reserved for move buttons.
        let x = d.x + chip.offsetWidth + 20 < innerWidth ? d.x + 14 : d.x - chip.offsetWidth - 14;
        let y = d.y + 16;
        const hintBelow = place && place.w > place.h && line?.dataset.below === 'true';
        if (d.kind === 'section' && place && place.y >= 0 && innerWidth >= 780) {
          // Use the end of the destination line, clear of the storefront header.
          x = innerWidth - chip.offsetWidth - 14;
          y = hintBelow ? place.y + 12 : place.y - chip.offsetHeight - 10;
        } else if (d.kind === 'item' && place?.card && place.y >= 0) {
          x = place.x > chip.offsetWidth + 16 ? place.x - chip.offsetWidth - 10 : place.x + 12;
          y = Math.min(place.y + 6, innerHeight - chip.offsetHeight - 6);
        } else if (hintBelow && y < place.y + 80 && y + chip.offsetHeight > place.y) {
          y = place.y > chip.offsetHeight + 10 ? place.y - chip.offsetHeight - 10 : place.y + 88;
        } else if (y + chip.offsetHeight > innerHeight) y = d.y - chip.offsetHeight - 14;
        chip.style.transform = `translate(${Math.max(4, Math.round(x))}px, ${Math.max(4, Math.round(y))}px)`;
      }
      d.raf = requestAnimationFrame(frame);
    }

    type Place = { target: number; x: number; y: number; w: number; h: number; hint?: string; card?: boolean };

    /** Between which two sections: the line goes across the page there. */
    function sectionTarget(d: Drag): Place | null {
      if (d.out) return null;
      // The rendered site also uses data-sid for custom styles. Only the editor
      // wrappers correspond one-to-one with the sections we can move.
      const els = Array.from(document.querySelectorAll<HTMLElement>('[data-canvas-section]'));
      if (!els.length) return d.kind === 'new' ? { target: 0, x: 0, y: 80, w: window.innerWidth, h: 4 } : null;
      const from = d.kind === 'new' ? -2 : els.findIndex((el) => el.dataset.sid === d.id);
      let k = els.length;
      for (let i = 0; i < els.length; i++) {
        const r = els[i].getBoundingClientRect();
        if (d.y < r.top + r.height / 2) {
          k = i;
          break;
        }
      }
      if (k === from || k === from + 1) return null;
      const y = k < els.length ? els[k].getBoundingClientRect().top : els[els.length - 1].getBoundingClientRect().bottom;
      return { target: k, x: 0, y: y - 2, w: window.innerWidth, h: 4 };
    }

    /** Between which two items of the same list: a bar beside them (a row) or across (a stack). */
    function itemTarget(d: Drag): Place | null {
      let items: { i: number; r: DOMRect }[];
      if (d.kind === 'nav') {
        items = Array.from(document.querySelectorAll<HTMLElement>(`[data-nav="${CSS.escape(d.key!)}"] [data-nav-item]`)).map((el) => ({ i: Number(el.dataset.navItem), r: el.getBoundingClientRect() }));
      } else {
        const wrapEl = document.querySelector(`[data-sid="${CSS.escape(d.id)}"]`);
        if (!wrapEl) return null;
        items = Array.from(wrapEl.querySelectorAll<HTMLElement>('[data-item]'))
          .map((el) => {
            const [key, i] = (el.dataset.item ?? '').split('.');
            return { key, i: Number(i), r: el.getBoundingClientRect() };
          })
          .filter((it) => it.key === d.key && Number.isFinite(it.i));
      }
      if (items.length < 2) return null;
      // Nearest item to the pointer; before or after it by the list's direction there.
      let best = items[0];
      let bestDist = Infinity;
      for (const it of items) {
        const dx = Math.max(it.r.left - d.x, 0, d.x - it.r.right);
        const dy = Math.max(it.r.top - d.y, 0, d.y - it.r.bottom);
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = it;
        }
      }
      const inRow = items.some((o) => o !== best && o.r.top < best.r.bottom - 4 && o.r.bottom > best.r.top + 4);
      const after = inRow ? d.x > best.r.left + best.r.width / 2 : d.y > best.r.top + best.r.height / 2;
      const pos = items.indexOf(best);
      const target = after ? (pos + 1 < items.length ? items[pos + 1].i : best.i + 1) : best.i;
      const from = d.index!;
      // Dropping it next to itself changes nothing.
      const nextOfFrom = items[items.findIndex((it) => it.i === from) + 1]?.i ?? from + 1;
      if (target === from || target === nextOfFrom) return null;
      const neighbor = d.kind === 'item' && document.querySelector<HTMLElement>(
        `[data-canvas-section][data-sid="${CSS.escape(d.id)}"] [data-item="${d.key}.${best.i}"]`
      );
      const name = neighbor && neighbor.innerText.trim().split('\n')[0].slice(0, 38);
      const hint = `Drop ${after ? 'after' : 'before'} ${name || 'item ' + (best.i + 1)}`;
      if (inRow) {
        const x = after ? best.r.right : best.r.left;
        const gap = after ? (items[pos + 1] && items[pos + 1].r.top < best.r.bottom ? (items[pos + 1].r.left - best.r.right) / 2 : 6) : pos > 0 && items[pos - 1].r.top < best.r.bottom ? -(best.r.left - items[pos - 1].r.right) / 2 : -6;
        const card = !!neighbor && neighbor.matches('[data-cols] > [data-item]') && !!neighbor.querySelector('[data-part="items.title"]');
        return { target, hint, card, x: x + gap - 2, y: best.r.top, w: 4, h: best.r.height };
      }
      const y = after ? best.r.bottom : best.r.top;
      return { target, hint, x: best.r.left, y: y + (after ? 4 : -6), w: best.r.width, h: 4 };
    }

    function onMove(e: PointerEvent) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      d.x = e.clientX;
      d.y = e.clientY;
      if (d.active || Math.hypot(d.x - d.startX, d.y - d.startY) < THRESHOLD) return;
      d.active = true;
      window.getSelection()?.removeAllRanges();
      (document.activeElement as HTMLElement | null)?.blur?.();
      document.documentElement.classList.add(styles.dragging);
      let label = '';
      if (d.kind === 'nav') {
        const el = document.querySelector<HTMLElement>(`[data-nav="${CSS.escape(d.key!)}"] [data-nav-item="${d.index}"]`);
        el?.setAttribute('data-item-drag', '');
        label = (el?.innerText ?? '').trim() || 'Menu link';
      } else if (d.kind === 'item') {
        const el = document.querySelector<HTMLElement>(`[data-sid="${CSS.escape(d.id)}"] [data-item="${d.key}.${d.index}"]`);
        el?.setAttribute('data-item-drag', '');
        label = (el?.innerText ?? '').trim().split('\n')[0].slice(0, 40) || 'Moving';
      } else {
        setDragging(d.id);
        const s = docRef.current.sections.find((x) => x.id === d.id);
        label = s ? labelOf(s) : '';
      }
      if (chipRef.current) {
        chipRef.current.textContent = label;
        chipRef.current.hidden = false;
      }
      d.raf = requestAnimationFrame(frame);
    }

    /** A section dragged in from the editor's Insert tiles: the editor sends where the pointer is. */
    function onInsertDrag(m: Extract<ToCanvas, { type: 'insertDrag' }>) {
      let d = drag.current;
      if (m.phase === 'cancel' || m.phase === 'drop') {
        if (d?.kind === 'new') {
          if (m.phase === 'drop') d.target = sectionTarget(d)?.target ?? -1;
          stopDrag(m.phase === 'drop');
        }
        else if (m.phase === 'drop') post({ type: 'insertCancelled' });
        return;
      }
      if (!d) {
        d = { kind: 'new', id: '', pointerId: -1, startX: 0, startY: 0, x: 0, y: 0, active: true, target: -1, raf: 0 };
        drag.current = d;
        document.documentElement.classList.add(styles.dragging);
        d.raf = requestAnimationFrame(frame);
      }
      if (d.kind !== 'new') return;
      d.out = m.phase === 'out';
      if (typeof m.x === 'number' && typeof m.y === 'number') {
        d.x = m.x;
        d.y = m.y;
      }
    }
    insertDragRef.current = onInsertDrag;
    const onUp = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || d.pointerId !== e.pointerId) return;
      if (d.active) {
        d.x = e.clientX;
        d.y = e.clientY;
        d.target = (d.kind === 'section' ? sectionTarget(d) : itemTarget(d))?.target ?? -1;
      }
      stopDrag(true);
    };
    const onCancel = (e: PointerEvent) => drag.current?.pointerId === e.pointerId && stopDrag(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && drag.current?.active && drag.current.kind !== 'new') {
        e.preventDefault();
        stopDrag(false);
      }
    };
    const onBlur = () => drag.current?.kind !== 'new' && stopDrag(false);
    // Photos and selected words have a drag of their own in the browser; a section drag wins.
    const onNativeDrag = (e: DragEvent) => {
      if (drag.current || !(e.target as Element | null)?.closest?.('[contenteditable]')) e.preventDefault();
    };
    // The site's own menu (marked data-nav / data-nav-item) can be dragged into a new order too.
    const onNavDown = (e: PointerEvent) => {
      if (mode !== 'full' || e.button !== 0 || e.pointerType === 'touch' || drag.current) return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-nav-item]');
      const nav = el?.closest<HTMLElement>('[data-nav]')?.dataset.nav;
      const i = Number(el?.dataset.navItem);
      if (!el || !nav || !Number.isInteger(i)) return;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Moves still arrive while the pointer stays over the page.
      }
      drag.current = { kind: 'nav', id: '', key: nav, index: i, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false, target: -1, raf: 0 };
    };
    document.addEventListener('pointerdown', onNavDown, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('dragstart', onNativeDrag);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('dragstart', onNativeDrag);
      document.removeEventListener('pointerdown', onNavDown, true);
    };
  }, [labelOf, stopDrag, mode]);

  // The size strip lies over the bottom of the window: the line being typed is scrolled clear of it.
  const sizeStrip = useRef<HTMLDivElement>(null);
  const sizing = mode === 'full' && typingIn ? sizes[typingIn] : undefined;
  useEffect(() => {
    if (!sizing) return;
    let pressed = false;
    let frame = 0;
    const clear = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const at = window.getSelection();
        const strip = sizeStrip.current;
        if (pressed || !strip || !at?.rangeCount) return;
        // The end of the selection that is moving: all of a long text selected is taller than the window.
        const end = document.createRange();
        if (at.focusNode) end.setStart(at.focusNode, at.focusOffset);
        let line = (at.focusNode && end.getBoundingClientRect?.().height ? end : at.getRangeAt(0)).getBoundingClientRect();
        if (!line.height) {
          // An empty line has no box of its own.
          const el = at.anchorNode instanceof Element ? at.anchorNode : at.anchorNode?.parentElement;
          if (!el || el.getBoundingClientRect().height > 100) return;
          line = el.getBoundingClientRect();
        }
        const under = line.bottom - (strip.getBoundingClientRect().top - 8);
        if (under > 0) window.scrollBy({ top: under, behavior: 'instant' });
      });
    };
    // Not while a press is still choosing words: the page would move under the pointer.
    const down = () => { pressed = true; };
    const up = () => { pressed = false; clear(); };
    // The press that began the typing is over by now.
    const first = setTimeout(clear, 300);
    document.addEventListener('selectionchange', clear);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    return () => {
      clearTimeout(first);
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', clear);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
    };
  }, [sizing, typingIn, doc]);

  // ── Messages from the editor ──
  useEffect(() => {
    // The section the page was just taken to, for a moment.
    let held: { id: string; until: number } | null = null;
    /** Its first line right below the site's sticky navigation. */
    function toTop(id: string, behavior: ScrollBehavior) {
      const section = document.querySelector<HTMLElement>(`[data-sid="${CSS.escape(id)}"]`);
      if (!section) return;
      const header = document.querySelector<HTMLElement>('[data-part="header"]');
      const inset = header && ['fixed', 'sticky'].includes(getComputedStyle(header).position)
        ? header.getBoundingClientRect().height : 0;
      section.style.scrollMarginBlockStart = `${inset}px`;
      section.scrollIntoView({ behavior, block: 'start' });
    }
    function onMessage(e: MessageEvent<ToCanvas>) {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const m = e.data;
      if (m?.type === 'sectionTools') setTools(m);
      if (m?.type === 'textSizes') setSizes(m.sizes);
      if (m?.type === 'mode') {
        setMode(m.mode);
        if (m.mode !== 'full') setMoving(null);
        // These two draw no boxes that would report the end of typing.
        if (m.mode === 'preview' || m.mode === 'simple') setTypingIn(null);
      }
      if (m?.type === 'insertion') {
        setGap(m.gap);
        if (m.gap?.quick.length) requestAnimationFrame(() => {
          const marker = document.querySelector<HTMLElement>('[data-insert-mark]');
          const y = marker?.getBoundingClientRect().top;
          if (marker && y !== undefined && (y < 130 || y > innerHeight - 110)) {
            marker.scrollIntoView({ block: 'center', behavior: 'instant' });
          }
        });
      }
      if (m?.type === 'hello') post({ type: 'ready' });
      if (m?.type === 'logo') setPreviewLogo(m.logo);
      if (m?.type === 'arrange') setArrange(m.on);
      if (m?.type === 'easy') {
        setEasy(m.on);
        setFixed(m.fixed);
        setSingle(m.single);
      }
      if (m?.type === 'around') {
        document.documentElement.toggleAttribute('data-point-at-words', m.words);
        document.documentElement.toggleAttribute('data-message', m.message);
        document.documentElement.toggleAttribute('data-plain', m.plain);
        if (m.calm) document.documentElement.dataset.calm = m.calm;
        else delete document.documentElement.dataset.calm;
      }
      if (m?.type === 'arrangeCommand') arrangeCommand.current?.(m.command);
      if (m?.type === 'measure') post({ type: 'measured', id: m.id, measured: measureSection(m.id) });
      if (m?.type === 'undoMovingSection' && typeof m.id === 'string') {
        const grip = document.querySelector<HTMLButtonElement>(
          `[data-sid="${CSS.escape(m.id)}"] [data-moving] [data-move="grip"]`
        );
        if (grip) {
          refocus.current = { id: m.id, which: 'grip' };
          post({ type: 'undoMove', id: m.id });
        }
      }
      const stale = m?.type === 'doc' && m.ack !== undefined && m.ack < sent.current.seq && Date.now() - sent.current.at < 2000;
      if (m?.type === 'doc' && !stale) {
        // An undo in the editor can take away the section being dragged: let go of it.
        const d = drag.current;
        if (d && !m.doc.sections.some((s) => s.id === d.id && !s.hidden)) stopDrag(false);
        setMoving(id => id && m.doc.sections.some(s => s.id === id && !s.hidden) ? id : null);
        setSynced(true);
        docRef.current = m.doc;
        setDoc(m.doc);
      }
      if (m?.type === 'insertDrag') insertDragRef.current?.(m);
      // The section tab is drawn at 1 / scale, so it stays a readable, hittable size however small the preview is.
      if (m?.type === 'zoom' && Number.isFinite(m.scale) && m.scale > 0) document.documentElement.style.setProperty('--editor-zoom', String(Math.min(1, m.scale)));
      // Apply tool scaling after this canvas has hydrated, when its message listener is running.
      if (m?.type === 'zoom' && Number.isFinite(m.scale) && m.scale > 0) document.documentElement.style.setProperty('--editor-tool-scale', String(1 / Math.min(1, m.scale)));
      if (m?.type === 'select') {
        setMoving(id => id === m.id ? id : null);
        setSelected(m.id);
        if (m.scroll && m.id) {
          held = { id: m.id, until: performance.now() + 1500 };
          toTop(m.id, smooth());
        }
      }
    }
    // A panel opening or closing just then makes the page wider or narrower and everything on it moves: go there again,
    // unless the person has started to scroll or press something.
    function onResize() {
      if (held && performance.now() < held.until) toTop(held.id, 'instant');
    }
    const letGo = () => { held = null; };
    // Links and forms stay put: the preview is for looking and typing, not browsing.
    function onClick(e: MouseEvent) {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!a) return;
      e.preventDefault();
      // The logo and the menu are changed where they are seen; the click that ends a drag of a menu link is not one.
      if (!easyRef.current || modeRef.current !== 'full' || drag.current || performance.now() - dragEndedAt.current < 200) return;
      if (a.matches('[data-part="header-brand"]')) post({ type: 'site', part: 'logo' });
      else if (a.matches('[data-nav-item]')) post({ type: 'site', part: 'menu' });
    }
    function onSubmit(e: SubmitEvent) {
      e.preventDefault();
    }
    document.documentElement.classList.add(styles.canvasDoc);
    window.addEventListener('message', onMessage);
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    window.addEventListener('resize', onResize);
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) window.addEventListener(type, letGo, { passive: true, capture: true });
    post({ type: 'ready' });
    return () => {
      window.removeEventListener('resize', onResize);
      for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) window.removeEventListener(type, letGo, { capture: true });
      document.documentElement.classList.remove(styles.canvasDoc);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
    };
  }, [stopDrag]);

  // Ctrl/Cmd+D in the preview copies the selected section (the editor decides whether it may).
  useEffect(() => {
    if (mode !== 'full' || !selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isCopyKey(e)) return;
      e.preventDefault();
      if (!e.repeat) post({ type: 'section', id: selected, act: 'copy' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, selected]);

  // A click on a photo (or Enter on one that has focus) asks the editor to open that photo's picker in
  // the panel. Only a click that stays put counts: a drag to reorder ends with a click that is swallowed,
  // and a section with no such photo among its fields (a product card, a logo) changes nothing.
  useEffect(() => {
    function askFor(img: HTMLImageElement) {
      const wrapEl = img.closest<HTMLElement>('[data-sid]');
      const section = docRef.current.sections.find((s) => s.id === wrapEl?.dataset.sid);
      if (!wrapEl || !section) return;
      const src = img.currentSrc || img.src;
      const key = photoKey(src);
      const same = Array.from(wrapEl.querySelectorAll('img')).filter((x) => photoKey(x.currentSrc || x.src) === key);
      const hit = photoFor(section.content, src, same.indexOf(img));
      if (hit) post({ type: 'photo', id: section.id, ...hit });
    }
    function onClick(e: MouseEvent) {
      // (A link around the photo has its click cancelled above, so a cancelled click still counts.)
      // Arranging: a click chooses a block (Arrange.tsx), never a photo.
      if (arrangingRef.current) return;
      if (e.button !== 0 || e.detail === 0 || drag.current) return;
      if (performance.now() - dragEndedAt.current < 200) return;
      const t = e.target;
      if (t instanceof HTMLImageElement) return askFor(t);
      // Something lies over the photo (a moving photo, or the words of a hero with its photo behind them):
      // the picture under the pointer is the one meant, unless what was pressed does something itself.
      if (!(t instanceof HTMLElement) || !t.closest('[data-sid]') || t.closest(OWN_CLICK)) return;
      // (A press also holds the pointer for the section, so the click itself always lands on the section.)
      const under = pictureUnder(document.elementsFromPoint(e.clientX, e.clientY), t);
      if (under) askFor(under);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented || arrangingRef.current) return;
      const t = e.target;
      if (!(t instanceof HTMLElement) || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY)$/.test(t.tagName)) return;
      // The picture itself, or a link / control that holds nothing but one picture.
      const img = t instanceof HTMLImageElement ? t : !(t.textContent ?? '').trim() && t.querySelectorAll('img').length === 1 ? t.querySelector('img') : null;
      if (!img) return;
      e.preventDefault();
      askFor(img);
    }
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // A section moved down is put back into the page by React, which drops focus from its button.
  useLayoutEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    const bar = document.querySelector(`[data-sid="${CSS.escape(r.id)}"] [data-bar]`);
    const el = bar?.querySelector<HTMLButtonElement>(`[data-move="${r.which}"]:not(:disabled)`)
      ?? bar?.querySelector<HTMLButtonElement>('[data-move="grip"]');
    if (el && document.activeElement !== el) el.focus();
    el?.closest('[data-sid]')?.scrollIntoView({
      block: window.innerWidth < 540 ? 'start' : 'nearest', behavior: smooth(),
    });
  }, [doc]);

  // The new item is on the page: the cursor goes to its first words. The wait is short: a refused
  // one (while a test runs) must not catch the cursor when another version of the page is shown later.
  const newItem = useRef<{ id: string; item: string; until: number } | null>(null);
  useLayoutEffect(() => {
    if (newItem.current && Date.now() > newItem.current.until) newItem.current = null;
    const n = newItem.current;
    const el = n && document.querySelector<HTMLElement>(`[data-sid="${CSS.escape(n.id)}"] [data-item="${CSS.escape(n.item)}"] :is([contenteditable], [role=textbox])`);
    if (!el) return;
    newItem.current = null;
    el.focus();
    el.scrollIntoView({ block: 'center', behavior: smooth() });
  }, [doc]);

  // The section's buttons stay below the site's own top, when that stays in view.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('[data-part="header"]');
    if (!easy || !header) return;
    const set = () => document.documentElement.style.setProperty('--site-top', `${['fixed', 'sticky'].includes(getComputedStyle(header).position) ? header.offsetHeight : 0}px`);
    const watch = new ResizeObserver(set);
    watch.observe(header);
    set();
    return () => watch.disconnect();
  }, [easy]);

  // An add button only shows whole.
  const parts = visible.map((s) => s.id).join();
  useEffect(() => {
    if (!easy) return;
    const watch = new IntersectionObserver((list) => list.forEach((e) => (e.target as HTMLElement).toggleAttribute('data-cut', e.isIntersecting && e.intersectionRatio < 0.95)), { threshold: [0, 0.95, 1] });
    document.querySelectorAll('[data-add-here]').forEach((el) => watch.observe(el));
    return () => watch.disconnect();
  }, [easy, parts, mode]);

  // A question is typed inside the line that folds its answer away: a space, or a press beside the words, would fold it.
  useEffect(() => {
    if (mode === 'preview') return;
    // Only a line that is typed in: one with fixed words (a product's "Material and care") still opens.
    const keepOpen = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.('[data-canvas-section] summary')?.querySelector('[contenteditable]')) e.preventDefault(); };
    document.addEventListener('click', keepOpen);
    return () => document.removeEventListener('click', keepOpen);
  }, [mode]);

  const api = useMemo<EditApi>(
    () => ({
      onResizeMode: (active) => post({ type: 'resizing', active }),
      onEdit: (id, path, value, separateUndo, undoGroup) => post({ type: 'edit', id, path, value, separateUndo, undoGroup }),
      raw: (id, path) => {
        let v: unknown = docRef.current.sections.find((x) => x.id === id)?.content;
        for (const part of path.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[part] : undefined;
        return typeof v === 'string' ? v : undefined;
      },
      addWith: (id, key, values) => post({ type: 'addItem', id, key, values }),
      addItem: easy ? (id, key, count) => {
        newItem.current = { id, item: `${key}.${count}`, until: Date.now() + 2000 };
        post({ type: 'addItem', id, key });
      } : undefined,
    }),
    [easy]
  );

  const select = useCallback((id: string) => {
    setSelected(id);
    post({ type: 'select', id });
  }, []);

  const stepBy = (id: string, dir: -1 | 1, which: 'grip' | 'up' | 'down') => {
    refocus.current = { id, which };
    step(id, dir);
  };

  // Sections shown between dates stay in the preview, dimmed while visitors don't see them, with a tag.
  const now = useSiteMinute(timeZone);
  const wrap = (s: Section, node: React.ReactNode) => {
    if (mode === 'preview') return <Fragment key={s.id}>{node}</Fragment>;
    if (mode === 'simple') return (
      <div key={s.id} data-sid={s.id} className={styles.wrap} data-selected={selected === s.id || undefined}>
        <div inert>{node}</div>
        <button type="button" className={styles.pick} aria-label={`Edit ${labelOf(s)}`} onClick={() => select(s.id)} />
      </div>
    );
    const name = labelOf(s);
    const i = visible.findIndex((x) => x.id === s.id);
    const when = showLabel(s.show, now);
    const off = !isShowing(s, now);
    return (
      <div
        key={s.id}
        data-sid={s.id}
        inert={!synced}
        data-canvas-section=""
        data-guided-passive={quiet || undefined}
        data-easy={easy || undefined}
        data-first-heading={quiet && i === 0 && !selected || undefined}
        className={styles.wrap}
        data-off={off || undefined}
        data-selected={selected === s.id || undefined}
        data-dragging={dragging === s.id || undefined}
        onPointerDownCapture={e => {
          const target = e.target as Element;
          if (!target.closest('[data-move]')) setMoving(null);
          if (!target.closest('[data-insert-mark]') && selected !== s.id) select(s.id);
        }}
        onFocusCapture={e => {
          if (!e.target.closest('[data-insert-mark]') && selected !== s.id) select(s.id);
          if (!e.target.closest('[data-move]')) setMoving(null);
          if (e.target.isContentEditable) {
            setTypingIn(s.id);
            post({ type: 'typing', active: true });
          }
        }}
        onBlurCapture={e => {
          if (e.target.isContentEditable) {
            setTypingIn(null);
            post({ type: 'typing', active: false });
          }
        }}
        onPointerDown={(e) => {
          // Empty parts of a section drag it too (mouse and pen; on a touch screen that is a scroll).
          if (e.pointerType === 'touch' || arranging) return;
          const t = e.target as Element;
          const w = e.currentTarget;
          // Only what is inside this section counts (the page's main area is focusable, for example).
          const control = t.closest(NO_DRAG);
          if ((control && w.contains(control)) || t.closest('[data-canvas-section]') !== w) return;
          // A photo, column or question moves within the section; anywhere else moves the section.
          const item = t.closest<HTMLElement>('[data-item]');
          if (item && w.contains(item)) {
            const [key, i] = (item.dataset.item ?? '').split('.');
            if (key && Number.isFinite(Number(i))) return beginDrag(s.id, e, { key, index: Number(i) });
          }
          beginDrag(s.id, e);
        }}
      >
        {easy ? (
          // Stays at the top of the window while its section is on screen, however tall the section is.
          <div className={styles.track}>
            <div className={styles.easyBar} data-bar role="group" aria-label={`${name} section`}>
              <button type="button" className={styles.doneTyping} onPointerDown={e => e.preventDefault()}
                onClick={() => (document.activeElement as HTMLElement | null)?.blur()}>Done typing</button>
              {/* What Up and Delete are about: the whole part, not the photo or the words just touched. */}
              <span className={styles.partName} aria-hidden="true">This part</span>
              <button type="button" data-move="up" aria-label={`Move ${name} up`} disabled={i <= 0} onClick={() => stepBy(s.id, -1, 'up')}><ArrowUp size={18} weight="bold" aria-hidden="true" /> Up</button>
              <button type="button" data-move="down" aria-label={`Move ${name} down`} disabled={i < 0 || i >= visible.length - 1} onClick={() => stepBy(s.id, 1, 'down')}><ArrowDown size={18} weight="bold" aria-hidden="true" /> Down</button>
              <button type="button" aria-label={`Edit ${name}`} onClick={() => { select(s.id); post({ type: 'section', id: s.id, act: 'edit' }); }}><PencilSimple size={18} weight="bold" aria-hidden="true" /> Edit</button>
              {!single.includes(s.id) && <button type="button" aria-label={`Copy ${name}`} title="Make a copy just below (Ctrl+D or ⌘D)" onClick={() => post({ type: 'section', id: s.id, act: 'copy' })}><Copy size={18} weight="bold" aria-hidden="true" /> Copy</button>}
              {!fixed.includes(s.id) && <button type="button" aria-label={`Delete ${name}`} onClick={() => post({ type: 'section', id: s.id, act: 'delete' })}><Trash size={18} weight="bold" aria-hidden="true" /> Delete</button>}
            </div>
          </div>
        ) : <div className={styles.bar} data-bar data-moving={moving === s.id || undefined} role="group" aria-label={`${name} section`}
          onKeyDown={e => {
            if (e.key === 'Escape' && moving === s.id && !drag.current?.active) {
              setMoving(null);
              e.currentTarget.querySelector<HTMLButtonElement>('[data-move="grip"]')?.focus();
            }
          }}>
          <button type="button" className={styles.editHeading}
            onClick={e => e.currentTarget.closest('[data-canvas-section]')?.querySelector<HTMLElement>('[data-part=title][contenteditable]:not([contenteditable=false])')?.focus()}>
            Edit heading
          </button>
          <button type="button" className={styles.doneTyping} onPointerDown={e => e.preventDefault()}
            onClick={() => {
              (document.activeElement as HTMLElement | null)?.blur();
              post({ type: 'finishedTyping', id: s.id });
            }}>Done typing</button>
          {tools?.typingUndo && mode === 'full' && selected === s.id && (
            <button type="button" className={styles.undoTyping} onPointerDown={e => e.preventDefault()}
              onClick={() => {
                (document.activeElement as HTMLElement | null)?.blur();
                post({ type: 'undoTyping', id: s.id });
              }}>Undo</button>
          )}
          <div className={styles.moveGroup} role="group" aria-label="Move section">
            <button
              type="button"
              className={styles.grip}
              data-move="grip"
              aria-label={moving === s.id ? `Drag ${name} or use arrow keys` : `Move ${name}. Drag, use arrow keys or show move buttons.`}
              aria-expanded={moving === s.id}
              title={moving === s.id ? 'Drag to move' : 'Drag to move or tap for arrows'}
              onClick={() => setMoving(s.id)}
              onPointerDown={(e) => beginDrag(s.id, e)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                stepBy(s.id, e.key === 'ArrowUp' ? -1 : 1, 'grip');
              }}
            >
              <DotsSixVertical size={14} weight="bold" aria-hidden="true" />
              <span>{moving === s.id ? 'Drag ' : 'Move section'}<b className={styles.position}>{moving !== s.id && ' · '}{i + 1} of {visible.length}</b></span>
              <small>{moving === s.id ? '↑ ↓ keys' : 'Click or drag'}</small>
            </button>
            <button type="button" className={styles.barBtn} data-move="up" aria-label={`Move ${name} up`} title="Move up" disabled={i <= 0} onClick={() => stepBy(s.id, -1, 'up')}>
              <ArrowUp size={16} weight="bold" aria-hidden="true" /> Up
            </button>
            <button type="button" className={styles.barBtn} data-move="down" aria-label={`Move ${name} down`} title="Move down" disabled={i < 0 || i >= visible.length - 1} onClick={() => stepBy(s.id, 1, 'down')}>
              <ArrowDown size={16} weight="bold" aria-hidden="true" /> Down
            </button>
          </div>
          {tools?.preview && mode === 'full' && selected === s.id && !moving && (
            <button type="button" className={styles.previewHere} onClick={() => post({ type: 'preview' })}>{tools.preview}</button>
          )}
          {moving === s.id && tools?.undoId === s.id && (
            <div className={tools.moveResult ? styles.moveResult : undefined} data-move="result">
              {tools.moveResult && <strong role="status">Moved · {tools.moveResult}</strong>}
              <button type="button" className={styles.undoMove} data-move="undo" onClick={() => {
                refocus.current = { id: s.id, which: 'grip' };
                post({ type: 'undoMove', id: s.id });
              }}>Undo move</button>
            </div>
          )}
          {moving === s.id && <button type="button" data-move="finish" className={styles.finishMove}
            aria-label="Done moving section" onClick={e => {
              setMoving(null);
              e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-move="grip"]')?.focus();
            }}>Done moving</button>}
        </div>}
        {when && (
          <span className={styles.when} data-off={off || undefined}>
            <CalendarBlank size={13} weight="bold" aria-hidden="true" />
            {when}
            {off ? <span className="sr-only">: visitors don&rsquo;t see it now</span> : null}
          </span>
        )}
        {node}
        {gap && (i === gap.index || (gap.index === visible.length && i === visible.length - 1)) && (
          <div className={styles.insertMark} data-end={gap.index === visible.length || undefined} data-insert-mark="">
            <span>{gap.label}</span>
            {!!gap.quick.length && <div role="group" aria-label="Add here" className={styles.quickAdd}>
              {gap.quick.map(tile => <button type="button" key={tile.key} onClick={() => post({ type: 'quickAdd', key: tile.key })}>
                <Plus aria-hidden /> {tile.label}
              </button>)}
              <div className={styles.insertOptions}>
                <button type="button" onClick={() => post({ type: 'insertionMenu', action: 'more' })}>More sections</button>
                <button type="button" onClick={() => post({ type: 'insertionMenu', action: 'cancel' })}>Cancel <kbd aria-hidden="true">Esc</kbd></button>
              </div>
            </div>}
          </div>
        )}
        {!moving && <button type="button" className={styles.plus} data-add-here="" aria-label={`Add a part here, after ${name}`} title="Add something here" onClick={() => post({ type: 'addAt', before: afterOf(s.id) })}>
          <Plus size={14} weight="bold" aria-hidden="true" /><span aria-hidden="true">Add a part here</span>
        </button>}
      </div>
    );
  };

  /** The section that follows `id` in the page (hidden or not); null at the end. */
  function afterOf(id: string): string | null {
    const all = doc.sections;
    return all[all.findIndex((x) => x.id === id) + 1]?.id ?? null;
  }

  return (
    <CanvasEditContext.Provider value={mode === 'full' || mode === 'guided' ? api : null}>
    <EditContext.Provider value={(mode === 'full' || mode === 'guided') && !arranging ? api : null}>
      {visible.length === 0 && mode !== 'preview' ? <p className={styles.blank}>This page is empty. Add a section from the list.</p> : children(mode === 'preview' ? { ...doc, sections: doc.sections.filter(s => isShowing(s, now)) } : arranging ? forArranging(doc) : doc, wrap, (mode === 'full' || mode === 'guided') && !arranging)}
      {mode === 'preview' && synced && <ScenePhotoStatus doc={doc} />}
      {/* In <body>, above everything: the page's own parts can make layers the line would sit under. */}
      {(mode === 'full' || mode === 'guided') && portal &&
        createPortal(
          <>
            <div ref={lineRef} data-drop-line="" className={styles.dropLine} hidden aria-hidden="true" />
            <div ref={chipRef} className={styles.chip} hidden aria-hidden="true" />
            {mode === 'full' && typingIn && sizes[typingIn] && (
              // Pressing a size must not take the caret out of the words.
              <div ref={sizeStrip} className={styles.textSize} role="group" aria-label="Text size" onPointerDown={e => e.preventDefault()}>
                <span aria-hidden="true">Text size</span>
                {textSizeOptions(doc.sections.find(x => x.id === typingIn)?.type).map(o => (
                  <button type="button" key={o.value} aria-pressed={sizes[typingIn] === o.value} onClick={() => post({ type: 'textSize', id: typingIn, size: o.value })}>{o.label}</button>
                ))}
              </div>
            )}
            <ItemGrips key={selected} sid={gap || quiet || moving || arranging || easy ? null : selected} doc={doc} onStep={moveItem} onGrab={(sid, key, index, e) => beginDrag(sid, e, { key, index })} />
          </>,
          document.body
        )}
      {arranging && portal && <Arrange doc={doc} docRef={docRef} commit={commitAdjust} post={post} hold={hold} commandRef={arrangeCommand} />}
      <p className={styles.live} role="status" aria-live="polite">
        {said}
      </p>
    </EditContext.Provider>
    </CanvasEditContext.Provider>
  );
}

/**
 * Small grips on the items (photos, columns, questions, buttons) of the selected section, so they
 * can be dragged on a touch screen too, where pressing elsewhere scrolls. Drawn over the page, not
 * inside it, so a grip never toggles a question open or becomes part of a link. A tap or click
 * reveals earlier/later controls. The arrow keys work directly on the grip.
 */
function ItemGrips({ sid, doc, onGrab, onStep }: { sid: string | null; doc: PageDoc; onStep: (sid: string, key: string, from: number, to: number) => void; onGrab: (sid: string, key: string, index: number, e: React.PointerEvent<HTMLElement>) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [spots, setSpots] = useState<{ key: string; index: number; x: number; y: number; count: number; label: string; inline: boolean; above: boolean }[]>([]);
  useEffect(() => {
    if (!sid) {
      const t = requestAnimationFrame(() => setSpots([]));
      return () => cancelAnimationFrame(t);
    }
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const wrapEl = document.querySelector(`[data-sid="${CSS.escape(sid)}"]`);
        const els = wrapEl ? Array.from(wrapEl.querySelectorAll<HTMLElement>('[data-item]')) : [];
        const toolScale = Number(getComputedStyle(document.documentElement).getPropertyValue('--editor-tool-scale')) || 1;
        const counts = new Map<string, number>();
        for (const el of els) {
          const k = (el.dataset.item ?? '').split('.')[0];
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        const visible = els
          .map((el) => {
            const [key, i] = (el.dataset.item ?? '').split('.');
            const r = el.getBoundingClientRect();
            const count = counts.get(key) ?? 0;
            const label = el.innerText.trim().split('\n')[0].slice(0, 44) || 'item ' + (Number(i) + 1);
            const inline = el.matches('[data-cols] > [data-item]') && !!el.querySelector('[data-part="items.title"]');
            return { key, label, count, inline, index: Number(i), x: r.left + 4, y: r.top + 4, above: r.top >= 72 * toolScale, ok: count > 1 && r.bottom > 0 && r.top < window.innerHeight };
          })
          .filter((p) => p.ok);
        setSpots(visible);
        setOpen(id => visible.some(p => p.key + '.' + p.index === id) ? id : null);
      });
    };
    measure();
    const wrapEl = document.querySelector(`[data-sid="${CSS.escape(sid)}"]`);
    const ro = new ResizeObserver(measure);
    // The handle lives outside the card. Treat both as one hover target.
    const chooseCard = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const grip = target?.closest<HTMLElement>('[data-item-grip]');
      const item = target && wrapEl?.contains(target) ? target.closest<HTMLElement>('[data-item]') : null;
      setCurrent(grip?.dataset.itemGrip ?? item?.dataset.item ?? null);
    };
    const leaveCanvas = () => setCurrent(null);
    if (wrapEl) ro.observe(wrapEl);
    document.addEventListener('pointerover', chooseCard);
    document.documentElement.addEventListener('pointerleave', leaveCanvas);
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('pointerover', chooseCard);
      document.documentElement.removeEventListener('pointerleave', leaveCanvas);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [sid, doc]);
  const menu = useRef<HTMLDivElement>(null);
  const returnToGrip = useRef<string | null>(null);
  // Wait for the handles to be back in the layout before restoring keyboard focus.
  useLayoutEffect(() => {
    if (!sid || open || !returnToGrip.current) return;
    const id = returnToGrip.current;
    returnToGrip.current = null;
    document.querySelector<HTMLElement>(`[data-item-grip="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }, [sid, open, doc]);
  const active = spots.find(p => p.key + '.' + p.index === open);
  const menuVisible = !!active && !!sid;
  // Teach the gesture on one card, then follow the pointer or keyboard focus.
  const highlighted = spots.find(p => p.inline && p.key + '.' + p.index === current)
    ?? spots.find(p => p.inline);
  // Grips are fixed overlays outside the cards. Highlight their source even
  // when keyboard focus moves from the grip into the move choices.
  const card = active ?? highlighted;
  const cardId = card?.inline ? card.key + '.' + card.index : null;
  useLayoutEffect(() => {
    if (!sid || !cardId) return;
    const item = document.querySelector(`[data-sid="${CSS.escape(sid)}"] [data-item="${CSS.escape(cardId)}"]`);
    item?.setAttribute('data-active-card', '');
    return () => { item?.removeAttribute('data-active-card'); };
  }, [sid, cardId, doc]);
  useEffect(() => {
    if (!menuVisible) return;
    const panel = menu.current;
    if (!panel) return;
    panel.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = (e: Event) => {
      if (e.target instanceof Node && !panel.contains(e.target)) setOpen(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
    };
  }, [menuVisible, open]);
  if (!sid) return null;
  return (
    <>
      {spots.map((p) => {
        const id = p.key + '.' + p.index;
        const close = () => {
          returnToGrip.current = id;
          setOpen(null);
        };
        const moveBy = (step: number) => {
          const to = p.index + step;
          if (to < 0 || to >= p.count) return;
          returnToGrip.current = p.key + '.' + to;
          onStep(sid, p.key, p.index, to);
          setOpen(null);
        };
        const neighbor = (index: number) => spots.find(other => other.key === p.key && other.index === index && Math.abs(other.y - p.y) < 4);
        const previous = neighbor(p.index - 1);
        const next = neighbor(p.index + 1);
        const opposite = p.inline && p.count > 2 && (p.index === 0 || p.index === p.count - 1)
          ? neighbor(p.index === 0 ? p.count - 1 : 0) : undefined;
        const menuWidth = (p.inline && previous && next) || opposite ? 488 : 306;
        return <Fragment key={id}>
        <button
          type="button"
          style={{ left: Math.round(p.x), top: Math.round(p.y), display: active ? 'none' : undefined }}
          aria-expanded={open === id}
          onClick={() => setOpen(open === id ? null : id)}
          data-item-grip={`${p.key}.${p.index}`}
          className={styles.itemGrip}
          data-card={p.inline || undefined}
          data-current={p === highlighted || undefined}
          onFocus={() => setCurrent(id)}
          onBlur={() => setCurrent(value => value === id ? null : value)}
          aria-label={`Move ${p.label} · ${p.index + 1} of ${p.count}. Click, drag or use arrow keys.`}
          title="Choose Move for buttons, drag, or use the arrow keys"
          onKeyDown={e => {
            const step = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : 0;
            if (!step) return;
            e.preventDefault();
            moveBy(step);
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            onGrab(sid, p.key, p.index, e);
          }}
        >
          <DotsSixVertical size={18} weight="bold" aria-hidden />
          <span aria-hidden="true">Move{p.inline && <span> card</span>}</span>
          {p.inline && <small aria-hidden="true">Click or drag</small>}
        </button>
        {open === id && <div ref={menu} role="group" aria-label={'Move ' + p.label} className={styles.moveItem}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
            }
          }}
          style={{
            width: `min(${menuWidth}px, calc(100vw / var(--editor-tool-scale, 1) - 8px))`,
            left: `clamp(4px, ${p.x}px, 100vw - ${menuWidth}px * var(--editor-tool-scale, 1) - 4px)`,
            top: p.inline ? p.y - 4 : p.above ? undefined : `calc(${p.y}px + 50px * var(--editor-tool-scale, 1))`,
            bottom: !p.inline && p.above ? `calc(100% - ${p.y}px + 6px)` : undefined,
            transformOrigin: !p.inline && p.above ? 'bottom left' : 'top left',
          }}>
          <span title={p.label}>{p.label}<small>{p.index + 1} of {p.count}</small></span>
          {p.index > 0 && <button type="button" onClick={() => moveBy(-1)}>
            {p.inline && previous ? <>Move before<small>{previous.label}</small></> : previous ? 'Move left' : 'Earlier'}
          </button>}
          {p.index < p.count - 1 && <button type="button" onClick={() => moveBy(1)}>
            {p.inline && next ? <>Move after<small>{next.label}</small></> : next ? 'Move right' : 'Later'}
          </button>}
          {opposite && <button type="button" onClick={() => moveBy(opposite.index - p.index)}>
            {p.index === 0 ? 'Move to end' : 'Move to start'}{p.inline && <small>of this group</small>}
          </button>}
          <button type="button" onClick={close}>Close<small aria-hidden="true">Esc</small></button>
        </div>}
        </Fragment>;
      })}
    </>
  );
}
