'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, DotsSixVertical, Plus } from '@phosphor-icons/react';
import { moveBefore, moveListItem } from '@/lib/builder/ops';
import type { PageDoc, Section } from '@/lib/builder/types';
import { EditContext, type EditApi } from './EditContext';
import styles from './Canvas.module.css';

/** Messages between the editor (parent window) and this preview (inside its iframe). */
export type ToCanvas =
  | { type: 'doc'; doc: PageDoc }
  /** The editor started listening after this preview said ready: say it again. */
  | { type: 'hello' }
  /** A site look the draft carries (PageDoc.look), as CSS; LiveCss applies it. Empty: the saved look. */
  | { type: 'css'; css: string }
  | { type: 'select'; id: string | null; scroll?: boolean }
  /** A new section dragged in from the editor's Insert tiles: the pointer, in this page's own pixels. */
  | { type: 'insertDrag'; phase: 'move' | 'out' | 'drop' | 'cancel'; x?: number; y?: number };
export type FromCanvas =
  | { type: 'ready' }
  | { type: 'select'; id: string }
  | { type: 'edit'; id: string; path: string; value: string }
  /** Section `id` dragged (or stepped) to just before `before`; null is the end of the page. */
  | { type: 'move'; id: string; before: string | null }
  /** An item of section `id`'s list `key` dragged from one place to another. */
  | { type: 'moveItem'; id: string; key: string; from: number; to: number }
  /** The + between sections: add a new section just before `before` (null: the end). */
  | { type: 'addAt'; before: string | null }
  /** Where a section dragged in from the Insert tiles was let go; null `before` is the end. */
  | { type: 'insertAt'; before: string | null }
  | { type: 'insertCancelled' }
  /** A link of the site's menu (`nav`, e.g. "header") dragged from one place to another. */
  | { type: 'navMove'; nav: string; from: number; to: number };

function post(msg: FromCanvas) {
  window.parent?.postMessage(msg, window.location.origin);
}

/**
 * Pressing on these does what they do (type, play, open); it never starts a drag of the section.
 * Links are not here: they do not go anywhere in the preview, so a photo tile or a card drags too.
 */
const NO_DRAG = 'button, input, select, textarea, label, summary, video, iframe, [contenteditable], [role="textbox"], [tabindex], [data-no-drag]';
/** How far the pointer must move before a press becomes a drag, so a click still just selects. */
const THRESHOLD = 5;

const noSubscribe = () => () => {};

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
  children,
}: {
  initialDoc: PageDoc;
  labelOf: (s: Section) => string;
  children: (doc: PageDoc, wrap: (s: Section, node: React.ReactNode) => React.ReactNode) => React.ReactNode;
}) {
  const [doc, setDoc] = useState(initialDoc);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  // The newest page, for handlers: also set straight away by a move, before React re-renders.
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  const drag = useRef<Drag | null>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const insertDragRef = useRef<((m: Extract<ToCanvas, { type: 'insertDrag' }>) => void) | null>(null);
  const chipRef = useRef<HTMLDivElement>(null);
  /** After a step with the up/down buttons or keys, the control to give focus back to. */
  const refocus = useRef<{ id: string; which: 'up' | 'down' | 'grip' } | null>(null);

  // The drop line is drawn into <body>, which exists only in the browser.
  const portal = useSyncExternalStore(noSubscribe, () => true, () => false);

  const visible = useMemo(() => doc.sections.filter((s) => !s.hidden), [doc]);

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
      if (d.kind !== 'nav') {
        if (d.y < zone) window.scrollBy(0, -speed(zone - d.y));
        else if (d.y > window.innerHeight - zone) window.scrollBy(0, speed(d.y - (window.innerHeight - zone)));
      }

      const line = lineRef.current;
      const place = d.kind === 'item' || d.kind === 'nav' ? itemTarget(d) : sectionTarget(d);
      d.target = place ? place.target : -1;
      if (line) {
        line.hidden = !place;
        if (place) {
          line.style.width = `${Math.round(place.w)}px`;
          line.style.height = `${Math.round(place.h)}px`;
          line.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)`;
        }
      }
      if (chipRef.current) chipRef.current.style.transform = `translate(${Math.round(d.x) + 14}px, ${Math.round(d.y) + 14}px)`;
      d.raf = requestAnimationFrame(frame);
    }

    type Place = { target: number; x: number; y: number; w: number; h: number };

    /** Between which two sections: the line goes across the page there. */
    function sectionTarget(d: Drag): Place | null {
      if (d.out) return null;
      const els = Array.from(document.querySelectorAll<HTMLElement>('[data-sid]'));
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
      if (inRow) {
        const x = after ? best.r.right : best.r.left;
        const gap = after ? (items[pos + 1] && items[pos + 1].r.top < best.r.bottom ? (items[pos + 1].r.left - best.r.right) / 2 : 6) : pos > 0 && items[pos - 1].r.top < best.r.bottom ? -(best.r.left - items[pos - 1].r.right) / 2 : -6;
        return { target, x: x + gap - 2, y: best.r.top, w: 4, h: best.r.height };
      }
      const y = after ? best.r.bottom : best.r.top;
      return { target, x: best.r.left, y: y + (after ? 4 : -6), w: best.r.width, h: 4 };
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
        if (d?.kind === 'new') stopDrag(m.phase === 'drop');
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
    const onUp = (e: PointerEvent) => drag.current?.pointerId === e.pointerId && stopDrag(true);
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
      if (e.button !== 0 || e.pointerType === 'touch' || drag.current) return;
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
  }, [labelOf, stopDrag]);

  // ── Messages from the editor ──
  useEffect(() => {
    function onMessage(e: MessageEvent<ToCanvas>) {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const m = e.data;
      if (m?.type === 'hello') post({ type: 'ready' });
      if (m?.type === 'doc') {
        // An undo in the editor can take away the section being dragged: let go of it.
        const d = drag.current;
        if (d && !m.doc.sections.some((s) => s.id === d.id && !s.hidden)) stopDrag(false);
        docRef.current = m.doc;
        setDoc(m.doc);
      }
      if (m?.type === 'insertDrag') insertDragRef.current?.(m);
      if (m?.type === 'select') {
        setSelected(m.id);
        if (m.scroll && m.id) {
          document.querySelector(`[data-sid="${CSS.escape(m.id)}"]`)?.scrollIntoView({ behavior: smooth(), block: 'start' });
        }
      }
    }
    // Links and forms stay put: the preview is for looking and typing, not browsing.
    function onClick(e: MouseEvent) {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (a) e.preventDefault();
    }
    function onSubmit(e: SubmitEvent) {
      e.preventDefault();
    }
    document.documentElement.classList.add(styles.canvasDoc);
    window.addEventListener('message', onMessage);
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    post({ type: 'ready' });
    return () => {
      document.documentElement.classList.remove(styles.canvasDoc);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
    };
  }, [stopDrag]);

  // A section moved down is put back into the page by React, which drops focus from its button.
  useLayoutEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    const bar = document.querySelector(`[data-sid="${CSS.escape(r.id)}"] [data-bar]`);
    const want = bar?.querySelector<HTMLButtonElement>(`[data-move="${r.which}"]`);
    const el = want && !want.disabled ? want : bar?.querySelector<HTMLButtonElement>('[data-move="grip"]');
    if (el && document.activeElement !== el) el.focus();
    el?.closest('[data-sid]')?.scrollIntoView({ block: 'nearest', behavior: smooth() });
  }, [doc]);

  const api = useMemo<EditApi>(() => ({ onEdit: (id, path, value) => post({ type: 'edit', id, path, value }) }), []);

  const select = useCallback((id: string) => {
    setSelected(id);
    post({ type: 'select', id });
  }, []);

  const stepBy = (id: string, dir: -1 | 1, which: 'up' | 'down' | 'grip') => {
    refocus.current = { id, which };
    step(id, dir);
  };

  const wrap = (s: Section, node: React.ReactNode) => {
    const name = labelOf(s);
    const i = visible.findIndex((x) => x.id === s.id);
    return (
      <div
        key={s.id}
        data-sid={s.id}
        className={styles.wrap}
        data-selected={selected === s.id || undefined}
        data-dragging={dragging === s.id || undefined}
        onPointerDownCapture={() => selected !== s.id && select(s.id)}
        onFocusCapture={() => selected !== s.id && select(s.id)}
        onPointerDown={(e) => {
          // Empty parts of a section drag it too (mouse and pen; on a touch screen that is a scroll).
          if (e.pointerType === 'touch') return;
          const t = e.target as Element;
          const w = e.currentTarget;
          // Only what is inside this section counts (the page's main area is focusable, for example).
          const control = t.closest(NO_DRAG);
          if ((control && w.contains(control)) || t.closest('[data-sid]') !== w) return;
          // A photo, column or question moves within the section; anywhere else moves the section.
          const item = t.closest<HTMLElement>('[data-item]');
          if (item && w.contains(item)) {
            const [key, i] = (item.dataset.item ?? '').split('.');
            if (key && Number.isFinite(Number(i))) return beginDrag(s.id, e, { key, index: Number(i) });
          }
          beginDrag(s.id, e);
        }}
      >
        <div className={styles.bar} data-bar role="group" aria-label={`${name} section`}>
          <button
            type="button"
            className={styles.grip}
            data-move="grip"
            aria-label={`Move ${name}: drag, or use the up and down arrow keys`}
            title="Drag to move"
            onPointerDown={(e) => beginDrag(s.id, e)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault();
              stepBy(s.id, e.key === 'ArrowUp' ? -1 : 1, 'grip');
            }}
          >
            <DotsSixVertical size={14} weight="bold" aria-hidden="true" />
            <span>{name}</span>
          </button>
          <button type="button" className={styles.barBtn} data-move="up" aria-label={`Move ${name} up`} title="Move up" disabled={i <= 0} onClick={() => stepBy(s.id, -1, 'up')}>
            <ArrowUp size={13} weight="bold" aria-hidden="true" />
          </button>
          <button type="button" className={styles.barBtn} data-move="down" aria-label={`Move ${name} down`} title="Move down" disabled={i < 0 || i >= visible.length - 1} onClick={() => stepBy(s.id, 1, 'down')}>
            <ArrowDown size={13} weight="bold" aria-hidden="true" />
          </button>
        </div>
        {node}
        {i === 0 && (
          <button type="button" className={`${styles.plus} ${styles.plusTop}`} aria-label={`Add a section before ${name}`} title="Add a section here" onClick={() => post({ type: 'addAt', before: s.id })}>
            <Plus size={14} weight="bold" aria-hidden="true" />
          </button>
        )}
        <button type="button" className={styles.plus} aria-label={`Add a section after ${name}`} title="Add a section here" onClick={() => post({ type: 'addAt', before: afterOf(s.id) })}>
          <Plus size={14} weight="bold" aria-hidden="true" />
        </button>
      </div>
    );
  };

  /** The section that follows `id` in the page (hidden or not); null at the end. */
  function afterOf(id: string): string | null {
    const all = doc.sections;
    return all[all.findIndex((x) => x.id === id) + 1]?.id ?? null;
  }

  return (
    <EditContext.Provider value={api}>
      {visible.length === 0 ? <p className={styles.blank}>This page is empty. Add a section from the list.</p> : children(doc, wrap)}
      {/* In <body>, above everything: the page's own parts can make layers the line would sit under. */}
      {portal &&
        createPortal(
          <>
            <div ref={lineRef} className={styles.dropLine} hidden aria-hidden="true" />
            <div ref={chipRef} className={styles.chip} hidden aria-hidden="true" />
            <ItemGrips sid={selected} doc={doc} onGrab={(sid, key, index, e) => beginDrag(sid, e, { key, index })} />
          </>,
          document.body
        )}
      <p className={styles.live} role="status" aria-live="polite">
        {said}
      </p>
    </EditContext.Provider>
  );
}

/**
 * Small grips on the items (photos, columns, questions, buttons) of the selected section, so they
 * can be dragged on a touch screen too, where pressing elsewhere scrolls. Drawn over the page, not
 * inside it, so a grip never toggles a question open or becomes part of a link. The panel's arrows
 * are the keyboard way to move items, so these are for pointers only.
 */
function ItemGrips({ sid, doc, onGrab }: { sid: string | null; doc: PageDoc; onGrab: (sid: string, key: string, index: number, e: React.PointerEvent<HTMLElement>) => void }) {
  const [spots, setSpots] = useState<{ key: string; index: number; x: number; y: number }[]>([]);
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
        const counts = new Map<string, number>();
        for (const el of els) {
          const k = (el.dataset.item ?? '').split('.')[0];
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        setSpots(
          els
            .map((el) => {
              const [key, i] = (el.dataset.item ?? '').split('.');
              const r = el.getBoundingClientRect();
              return { key, index: Number(i), x: r.left + 4, y: r.top + 4, ok: (counts.get(key) ?? 0) > 1 && r.bottom > 0 && r.top < window.innerHeight };
            })
            .filter((p) => p.ok)
        );
      });
    };
    measure();
    const wrapEl = document.querySelector(`[data-sid="${CSS.escape(sid)}"]`);
    const ro = new ResizeObserver(measure);
    if (wrapEl) ro.observe(wrapEl);
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [sid, doc]);
  if (!sid) return null;
  return (
    <>
      {spots.map((p) => (
        <div
          key={`${p.key}.${p.index}`}
          className={styles.itemGrip}
          aria-hidden="true"
          title="Drag to move"
          style={{ transform: `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)` }}
          onPointerDown={(e) => {
            e.preventDefault();
            onGrab(sid, p.key, p.index, e);
          }}
        >
          <DotsSixVertical size={14} weight="bold" />
        </div>
      ))}
    </>
  );
}
