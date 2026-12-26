// "Move & resize" on the editor's preview (the Designer view only; docs/pixel-layout-design.md). Blocks are the
// elements the renderer marks with data-block. A drag changes the element directly while it moves and becomes one
// change to the page when it ends; keys, the panel's number fields and Reset make the same change.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DESKTOP_MIN, PHONE_MAX, adjustedBlocks, blockLabel, boxOf, clampRect, dragRect, fitWords, growFor, offsetBox, snapLines, snapRect,
  stackTo, widthPercent, type AdjustChange, type Bounds, type Box, type Device, type Grip, type Guides, type Rect,
} from '@/lib/builder/adjust';
import type { PageDoc, Section } from '@/lib/builder/types';
import styles from './Arrange.module.css';

/** What the editor asks the preview to do to a block. */
export type ArrangeCommand =
  /** The panel's number fields: pixels from the column's left and the section's top, at the width being edited. */
  | { op: 'set'; values: Partial<Record<'x' | 'y' | 'w' | 'h', number>> }
  | { op: 'stack'; where: 'front' | 'back' }
  | { op: 'reset' }
  | { op: 'resetSection'; sid: string }
  | { op: 'select'; sid: string; path: string | null };

/** The selected block as the editor's panel shows it. */
export interface BlockReport {
  sid: string;
  path: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** It has been moved or resized in this layout. */
  adjusted: boolean;
}

export type ArrangeMessage =
  | { type: 'block'; block: BlockReport | null; device: Device | null }
  | { type: 'adjust'; change: AdjustChange; key?: string; seq: number }
  | { type: 'history'; act: 'undo' | 'redo' };

/**
 * The preview's messages to the editor. While the page is held (a pointer is down on it), what would open or change
 * the settings panel waits: the panel takes width from the preview, so the page would shrink and move under the
 * pointer, and the block being dragged would land somewhere else.
 */
export function holdable<M extends { type: string }>(send: (message: M) => void) {
  let waiting: M[] | null = null;
  return {
    post(message: M) {
      if (waiting && (message.type === 'select' || message.type === 'block')) waiting.push(message);
      else send(message);
    },
    hold(on: boolean) {
      if (on) waiting ??= [];
      else {
        const due = waiting;
        waiting = null;
        due?.forEach(send);
      }
    },
  };
}

const PREFIX: Record<Device, 'd' | 'p'> = { desktop: 'd', phone: 'p' };
/** A press becomes a drag after this far, so a click only selects. */
const THRESHOLD = 3;
/** Snapping reaches this far, in screen pixels. */
const SNAP = 6;
/** How much wider than its words a fitted text block is made. */
const SPARE = 0.1;

export const layoutNow = (): Device | null =>
  window.matchMedia(`(max-width: ${PHONE_MAX}px)`).matches ? 'phone' : window.matchMedia(`(min-width: ${DESKTOP_MIN}px)`).matches ? 'desktop' : null;

interface Selection {
  sid: string;
  path: string;
}

const find = (sel: Selection) =>
  document.querySelector<HTMLElement>(`[data-canvas-section][data-sid="${CSS.escape(sel.sid)}"] [data-block="${CSS.escape(sel.path)}"]`);

const sectionOf = (el: Element) => el.closest<HTMLElement>('[data-section]');

/** Page coordinates: they stay put while the preview scrolls. */
function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width, height: r.height };
}

/** The section's content column: what x and w are percentages of (the CSS makes it the size container). [data-column]
 *  marks it in a section without a .site-container (components/storefront/drop/sections.tsx). */
function columnOf(section: HTMLElement): Rect {
  const el = section.querySelector<HTMLElement>('.site-container, [data-column]') ?? section;
  const r = rectOf(el);
  const css = getComputedStyle(el);
  const left = parseFloat(css.paddingLeft) || 0;
  const right = parseFloat(css.paddingRight) || 0;
  return { ...r, left: r.left + left, width: r.width - left - right };
}

function boundsOf(section: HTMLElement, column: Rect, el: HTMLElement): Bounds {
  const top = rectOf(section).top;
  // Words over a photo stay on the photo: that section can't grow under it.
  const stage = el.closest<HTMLElement>('[data-photo-stage]') ?? el.closest('.site-container')?.parentElement;
  const behind = stage && stage !== section && stage.parentElement === section && stage.querySelector('img') ? rectOf(stage) : null;
  return { left: column.left, right: column.left + column.width, top, ...(behind ? { bottom: behind.top + behind.height } : {}) };
}

type Ink = Rect & { align: 'left' | 'center' | 'right' };

/** Where the words themselves are, for a text block wider than they need. Null for anything else. */
function inkOf(el: HTMLElement, fitted?: boolean): Ink | null {
  if (el.dataset.blockKind === 'photo' || el.querySelector('img, video, iframe, button, input') || el.tagName === 'LI' || el.tagName === 'DETAILS') return null;
  // A button's size is its padding, not its words.
  if (el.tagName === 'A') return null;
  const range = document.createRange();
  range.selectNodeContents(el);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 1);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  const box = rectOf(el);
  const css = getComputedStyle(el);
  const before = parseFloat(css.paddingLeft) || 0;
  const words = right - left;
  const tight = Math.ceil(words + before + (parseFloat(css.paddingRight) || 0));
  // Room to spare, so the words keep their lines at other widths, where the text is a little larger or smaller for
  // its column than it is here. It goes on the side the alignment leaves free. (The rects are as drawn on screen.)
  // A block already narrowed has only its own room to spare: a box wider than it would jump at the column's edge.
  const spare = Math.max(0, Math.min(Math.ceil(words * SPARE) + 2, fitted ? Math.floor(box.width) - tight : Infinity));
  const width = tight + spare;
  const align = css.textAlign === 'center' ? 'center' : css.textAlign === 'right' || css.textAlign === 'end' ? 'right' : 'left';
  const lead = align === 'center' ? spare / 2 : align === 'right' ? spare : 0;
  // A block already narrowed to move its words is still moved by them, however little room is left.
  return fitted || width < box.width - 8 ? { ...box, left: left - before - lead + window.scrollX, width, align } : null;
}

/** Puts an override on the element at once (the preview's own copy), and returns how to take it off again. */
function paint(el: HTMLElement, section: HTMLElement, device: Device) {
  const p = PREFIX[device];
  const before = { adj: el.getAttribute('data-adj'), style: el.getAttribute('style'), section: section.getAttribute('data-adjusted') };
  const restore = () => {
    const put = (node: HTMLElement, name: string, value: string | null) => (value === null ? node.removeAttribute(name) : node.setAttribute(name, value));
    put(el, 'data-adj', before.adj);
    put(el, 'style', before.style);
    put(section, 'data-adjusted', before.section);
  };
  const apply = (box: Box | null) => {
    const others = (before.adj ?? '').split(' ').filter((t) => t && t !== p && !t.startsWith(p));
    const mine: string[] = [];
    if (box) {
      mine.push(p);
      el.style.setProperty(`--adj-${p}x`, String(box.x ?? 0));
      el.style.setProperty(`--adj-${p}y`, String(box.y ?? 0));
      el.style.setProperty(`--adj-${p}z`, String(box.z ?? 1));
      if (box.w !== undefined) {
        mine.push(`${p}w`);
        el.style.setProperty(`--adj-${p}w`, String(box.w));
      }
      if (box.h !== undefined) {
        mine.push(el.dataset.blockKind === 'photo' ? `${p}fh` : `${p}h`);
        el.style.setProperty(`--adj-${p}h`, String(box.h));
      }
    }
    const tokens = [...others, ...mine];
    if (tokens.length) el.setAttribute('data-adj', tokens.join(' '));
    else el.removeAttribute('data-adj');
    const marked = new Set((before.section ?? '').split(' ').filter(Boolean));
    marked.add(p);
    section.setAttribute('data-adjusted', [...marked].join(' '));
  };
  return { apply, restore };
}

/** How much taller the section needs to be for its moved blocks, as they are drawn now. */
function measureGrow(section: HTMLElement, device: Device): number {
  const column = columnOf(section);
  const bottoms = Array.from(section.querySelectorAll<HTMLElement>(`[data-adj~="${PREFIX[device]}"]`)).map((el) => {
    const r = rectOf(el);
    return r.top + r.height;
  });
  return growFor(bottoms, column.top + column.height);
}

/** One block being changed: where it started, what it snaps to, and the override that reaches a rectangle. */
function begin(el: HTMLElement, box: Box, device: Device) {
  const section = sectionOf(el)!;
  const column = columnOf(section);
  const start = rectOf(el);
  // Text is measured and moved by its words. Only a block with no width the client chose is narrowed to fit them.
  const fitted = box.fit === true;
  const free = box.w === undefined || fitted;
  const ink = inkOf(el, fitted);
  const bounds0 = () => boundsOf(section, column, el);
  const painted = paint(el, section, device);
  // Where the preset puts a box of this size.
  const home = (size: Box) => {
    painted.apply({ ...size, x: 0, y: 0 });
    return rectOf(el);
  };
  // Where the preset puts it, at the width it would have unmoved, and its words there.
  const loose: Box = { ...box };
  if (free) {
    delete loose.w;
    delete loose.fit;
  }
  const preset = home(loose);
  const presetInk = free && ink ? inkOf(el, fitted) : null;
  painted.apply(box);
  const others = Array.from(section.querySelectorAll<HTMLElement>('[data-block]'))
    .filter((other) => other !== el && other.offsetWidth > 0)
    .map(rectOf);
  const lines = snapLines([column, ...others]);
  const bounds = bounds0();
  /** The rectangle a drag starts from: the words' own for a move. */
  const from = (grip: Grip): Rect => (grip === 'move' && ink ? ink : start);
  /** Where the preset puts that same rectangle. */
  const home0 = (grip: Grip): Rect => {
    const f = from(grip);
    if (grip === 'move' && presetInk) return presetInk;
    return { ...f, left: preset.left + (f.left - start.left), top: preset.top };
  };
  /** Draws the block at `target` (measured like from(grip)), and says which override that is. */
  function reach(target: Rect, grip: Grip): Box {
    const origin = from(grip);
    const dx = target.left - origin.left;
    const dy = target.top - origin.top;
    const resizedW = grip !== 'move' && Math.abs(target.width - origin.width) >= 0.5;
    const resizedH = grip !== 'move' && Math.abs(target.height - origin.height) >= 0.5;
    const back = home0(grip);
    // Back on the preset place: no offset, and no width taken only to make the move.
    if (grip === 'move' && free && Math.abs(target.left - back.left) < 0.5 && Math.abs(target.top - back.top) < 0.5) {
      const next = { ...loose, x: 0, y: 0 };
      painted.apply(next);
      return next;
    }
    const next: Box = { ...box };
    let goal = grip !== 'move' ? target : { ...start, left: start.left + dx, top: start.top + dy };
    if (resizedW) {
      next.w = widthPercent(target.width, column.width);
      delete next.fit;
    }
    if (resizedH) next.h = Math.round(target.height);
    // Words moved sideways in a wider block: the block gives up only the width that would hang off the column.
    if (grip === 'move' && free && ink && Math.abs(dx) >= 0.5) {
      const fit = fitWords(target, preset.width, ink.align, column);
      if (fit.width < preset.width - 0.5) Object.assign(next, { w: widthPercent(fit.width, column.width), fit: true });
      else {
        delete next.w;
        delete next.fit;
      }
      goal = { ...goal, ...fit };
    } else if (grip === 'move') goal = clampRect(goal, bounds, 'move');
    const natural = home(next);
    Object.assign(next, offsetBox(goal, natural, column.width));
    painted.apply(next);
    // A minimum height smaller than the words does nothing: keep what was drawn.
    if (resizedH && el.dataset.blockKind !== 'photo') next.h = Math.round(rectOf(el).height);
    return next;
  }
  return { section, column, lines, bounds, reach, from, home: home0, painted, grow: () => measureGrow(section, device) };
}

type Session = ReturnType<typeof begin>;

export default function Arrange({
  doc,
  docRef,
  commit,
  post,
  hold,
  commandRef,
}: {
  doc: PageDoc;
  docRef: React.RefObject<PageDoc>;
  /** Applies a change to the preview's page at once and tells the editor. */
  commit: (change: AdjustChange, key?: string) => void;
  post: (message: Exclude<ArrangeMessage, { type: 'adjust' }>) => void;
  /** Keeps the editor's panel as it is while a pointer is down (holdable). */
  hold: (on: boolean) => void;
  commandRef: React.RefObject<((c: ArrangeCommand) => void) | null>;
}) {
  const [selected, setSelected] = useState<Selection | null>(null);
  const selectedRef = useRef(selected);
  const [said, setSaid] = useState('');
  const outline = useRef<HTMLDivElement>(null);
  const guideX = useRef<HTMLDivElement>(null);
  const guideY = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    pointerId: number;
    grip: Grip;
    sel: Selection;
    x: number;
    y: number;
    session: Session | null;
    box: Box | null;
  } | null>(null);
  const dragged = useRef(false);

  const sectionData = useCallback((sid: string): Section | undefined => docRef.current.sections.find((s) => s.id === sid), [docRef]);

  const report = useCallback(
    (sel: Selection | null) => {
      const device = layoutNow();
      const el = sel && find(sel);
      const sec = sel && sectionData(sel.sid);
      if (!sel || !el || !sec || !device) return post({ type: 'block', block: null, device });
      const section = sectionOf(el)!;
      const column = columnOf(section);
      const r = rectOf(el);
      // X is the left edge of the words' own box (a little spare included), as the number field sets it.
      const left = inkOf(el, boxOf(sec, sel.path, device)?.fit)?.left ?? r.left;
      post({
        type: 'block',
        device,
        block: {
          ...sel,
          label: blockLabel(sel.path, sec.type),
          x: Math.round(left - column.left),
          y: Math.round(r.top - rectOf(section).top),
          w: Math.round(r.width),
          h: Math.round(r.height),
          adjusted: !!boxOf(sec, sel.path, device),
        },
      });
    },
    [post, sectionData]
  );

  const select = useCallback((sel: Selection | null) => {
    selectedRef.current = sel;
    setSelected(sel);
  }, []);

  /** Draws the guide lines a drag has snapped to; none when not dragging. */
  const guides = useCallback((g: Guides) => {
    for (const [ref, at, axis] of [[guideX, g.x, 'x'], [guideY, g.y, 'y']] as const) {
      const line = ref.current;
      if (!line) continue;
      line.hidden = at === undefined;
      if (at !== undefined) line.style.transform = axis === 'x' ? `translateX(${at - window.scrollX}px)` : `translateY(${at - window.scrollY}px)`;
    }
  }, []);

  /** One change made without dragging: keys, the panel's fields. */
  const change = useCallback(
    (sel: Selection, grip: Grip, target: (from: Rect, session: Session) => Rect, key?: string) => {
      const device = layoutNow();
      const el = find(sel);
      const sec = sectionData(sel.sid);
      if (!device || !el || !sec) return;
      const session = begin(el, boxOf(sec, sel.path, device) ?? {}, device);
      const from = session.from(grip);
      const box = session.reach(clampRect(target(from, session), session.bounds, grip), grip);
      const grow = session.grow();
      session.painted.restore();
      commit({ sid: sel.sid, device, boxes: { [sel.path]: box }, grow }, key);
    },
    [commit, sectionData]
  );

  /** "Reset to preset" for one block or (with no path) the whole section, in this layout. */
  const reset = useCallback(
    (sid: string, path: string | null) => {
      const device = layoutNow();
      const sec = sectionData(sid);
      if (!device || !sec) return;
      const paths = path ? [path] : adjustedBlocks(sec, device);
      const undone = paths.flatMap((p) => {
        const el = find({ sid, path: p });
        const section = el && sectionOf(el);
        if (!el || !section) return [];
        const painted = paint(el, section, device);
        painted.apply(null);
        return [{ painted, section }];
      });
      const grow = path && undone[0] ? measureGrow(undone[0].section, device) : 0;
      undone.forEach((u) => u.painted.restore());
      commit({ sid, device, boxes: Object.fromEntries(paths.map((p) => [p, null])), grow });
      setSaid(path ? `${blockLabel(path, sec.type)} is back to the preset.` : 'The section is back to the preset.');
    },
    [commit, sectionData]
  );

  useEffect(() => {
    commandRef.current = (c) => {
      const sel = selectedRef.current;
      if (c.op === 'select') select(c.path ? { sid: c.sid, path: c.path } : null);
      else if (c.op === 'resetSection') reset(c.sid, null);
      else if (!sel) return;
      else if (c.op === 'reset') reset(sel.sid, sel.path);
      else if (c.op === 'stack') {
        const device = layoutNow();
        const sec = sectionData(sel.sid);
        if (!device || !sec) return;
        const box = { ...boxOf(sec, sel.path, device), z: stackTo(sec, sel.path, device, c.where) };
        commit({ sid: sel.sid, device, boxes: { [sel.path]: box }, grow: sec.adjust?.[device]?.grow ?? 0 });
      } else {
        const v = c.values;
        const grip: Grip = v.w !== undefined || v.h !== undefined ? 'corner' : 'move';
        change(sel, grip, (from, session) => ({
          left: v.x === undefined ? from.left : session.column.left + v.x,
          top: v.y === undefined ? from.top : rectOf(session.section).top + v.y,
          width: v.w ?? from.width,
          height: v.h ?? from.height,
        }));
        // Told again even when nothing could move: the field shows what was applied.
        report(sel);
      }
    };
    return () => {
      commandRef.current = null;
    };
  }, [change, commandRef, commit, report, reset, sectionData, select]);

  // The page is for arranging: blocks can be tabbed to, in the preset's own order.
  useEffect(() => {
    document.documentElement.setAttribute('data-arranging', '');
    return () => {
      document.documentElement.removeAttribute('data-arranging');
      document.querySelectorAll('[data-arrange-focus]').forEach((el) => {
        el.removeAttribute('tabindex');
        el.removeAttribute('aria-label');
        el.removeAttribute('data-arrange-focus');
      });
      document.querySelectorAll('[data-arrange-selected]').forEach((el) => el.removeAttribute('data-arrange-selected'));
    };
  }, []);

  // After every change to the page: name the blocks, keep the selection on one that still exists, tell the editor.
  useLayoutEffect(() => {
    document.querySelectorAll<HTMLElement>('[data-canvas-section] [data-block]').forEach((el) => {
      const sec = sectionData(el.closest<HTMLElement>('[data-canvas-section]')!.dataset.sid!);
      if (!sec) return;
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${blockLabel(el.dataset.block!, sec.type)}. Arrow keys move it.`);
      el.setAttribute('data-arrange-focus', '');
    });
    document.querySelectorAll('[data-arrange-selected]').forEach((el) => el.removeAttribute('data-arrange-selected'));
    const el = selected && find(selected);
    el?.setAttribute('data-arrange-selected', '');
    report(el ? selected : null);
  }, [doc, selected, report, sectionData]);

  // The frame and handles follow the block: it moves under them as the page scrolls, loads or is dragged.
  useEffect(() => {
    let raf = 0;
    let last = '';
    const follow = () => {
      const box = outline.current;
      const el = selectedRef.current && find(selectedRef.current);
      if (box) {
        box.hidden = !el;
        if (el) {
          const r = el.getBoundingClientRect();
          const next = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
          if (next !== last) {
            last = next;
            box.style.transform = `translate(${r.left}px, ${r.top}px)`;
            box.style.width = `${r.width}px`;
            box.style.height = `${r.height}px`;
          }
        } else last = '';
      }
      raf = requestAnimationFrame(follow);
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, []);

  // A layout's width decides which layout is being edited.
  useEffect(() => {
    const again = () => report(selectedRef.current);
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, [report]);

  useEffect(() => {
    const zoom = () => Number(getComputedStyle(document.documentElement).getPropertyValue('--editor-tool-scale')) || 1;

    function blockAt(target: EventTarget | null): Selection | null {
      const el = (target as Element | null)?.closest?.<HTMLElement>('[data-block]');
      const sid = el?.closest<HTMLElement>('[data-canvas-section]')?.dataset.sid;
      return el && sid ? { sid, path: el.dataset.block! } : null;
    }

    function end(keep: boolean) {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      guides({});
      if (!d.session) return;
      dragged.current = true;
      setTimeout(() => (dragged.current = false), 0);
      const device = layoutNow();
      const grow = keep && d.box && device ? d.session.grow() : 0;
      d.session.painted.restore();
      if (keep && d.box && device) {
        commit({ sid: d.sel.sid, device, boxes: { [d.sel.path]: d.box }, grow });
        const sec = sectionData(d.sel.sid);
        if (sec) setSaid(`${blockLabel(d.sel.path, sec.type)} ${d.grip === 'move' ? 'moved' : 'resized'}.`);
      }
    }

    function onDown(e: PointerEvent) {
      if (e.button !== 0 || drag.current) return;
      hold(true);
      const target = e.target as Element;
      const handle = target.closest<HTMLElement>('[data-handle]');
      const now = selectedRef.current;
      const hit = handle ? now : blockAt(target);
      if (!hit) {
        // Anywhere else on a section deselects; the panel's and the handles' own buttons do not.
        if (!target.closest('[data-arrange-ui]')) select(null);
        return;
      }
      const chosen = !!now && now.sid === hit.sid && now.path === hit.path;
      // A finger on a block that is not selected yet scrolls the page; the tap (click) selects it.
      if (e.pointerType === 'touch' && !chosen) return;
      e.preventDefault();
      if (!chosen) select(hit);
      if (!handle) find(hit)?.focus({ preventScroll: true });
      drag.current = { pointerId: e.pointerId, grip: (handle?.dataset.handle as Grip) ?? 'move', sel: hit, x: e.clientX + window.scrollX, y: e.clientY + window.scrollY, session: null, box: null };
    }

    let pointer = { x: 0, y: 0, alt: false };
    let raf = 0;
    function step() {
      raf = 0;
      const d = drag.current;
      if (!d) return;
      const dx = pointer.x + window.scrollX - d.x;
      const dy = pointer.y + window.scrollY - d.y;
      if (!d.session) {
        if (Math.hypot(dx, dy) < THRESHOLD) return;
        const device = layoutNow();
        const el = find(d.sel);
        const sec = sectionData(d.sel.sid);
        if (!device || !el || !sec) return void (drag.current = null);
        d.session = begin(el, boxOf(sec, d.sel.path, device) ?? {}, device);
      }
      const from = d.session.from(d.grip);
      let rect = dragRect(from, d.grip, dx, dy);
      let lines: Guides = {};
      if (!pointer.alt) {
        const snapped = snapRect(rect, d.session.lines, SNAP * zoom(), d.grip, d.grip === 'move' ? d.session.home('move') : undefined);
        rect = snapped.rect;
        lines = snapped.guides;
      }
      d.box = d.session.reach(clampRect(rect, d.session.bounds, d.grip), d.grip);
      guides(lines);
    }

    function onMove(e: PointerEvent) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      pointer = { x: e.clientX, y: e.clientY, alt: e.altKey };
      e.preventDefault();
      // Near the top or bottom of the preview the page scrolls.
      const zone = 48 * zoom();
      if (d.session && e.clientY < zone) window.scrollBy(0, -12);
      else if (d.session && e.clientY > window.innerHeight - zone) window.scrollBy(0, 12);
      if (!raf) raf = requestAnimationFrame(step);
    }
    function onUp(e: PointerEvent) {
      const d = drag.current;
      if (d && e.pointerId !== d.pointerId) return;
      hold(false);
      if (!d) return;
      if (raf) cancelAnimationFrame(raf);
      pointer = { x: e.clientX, y: e.clientY, alt: e.altKey };
      step();
      end(true);
    }
    const onCancel = (e: PointerEvent) => {
      if (drag.current && e.pointerId !== drag.current.pointerId) return;
      hold(false);
      end(false);
    };
    const onBlur = () => {
      hold(false);
      end(false);
    };

    // Links, questions and photos do nothing here; a click only selects.
    function onClick(e: MouseEvent) {
      if ((e.target as Element | null)?.closest?.('[data-arrange-ui]')) return;
      if (!(e.target as Element | null)?.closest?.('[data-canvas-section]')) return;
      e.preventDefault();
      e.stopPropagation();
      const hit = !dragged.current && blockAt(e.target);
      if (hit) select(hit);
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (drag.current) end(false);
        else select(null);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
        e.preventDefault();
        post({ type: 'history', act: e.key === 'y' || e.shiftKey ? 'redo' : 'undo' });
        return;
      }
      const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!arrow || e.altKey || e.metaKey || e.ctrlKey) return;
      const target = e.target as Element;
      const handle = target.closest<HTMLElement>('[data-handle]');
      const sel = handle ? selectedRef.current : blockAt(target);
      if (!sel) return;
      e.preventDefault();
      const grip = (handle?.dataset.handle as Grip | undefined) ?? 'move';
      const size = e.shiftKey ? 10 : 1;
      const device = layoutNow();
      change(sel, grip, (from) => dragRect(from, grip, arrow[0] * size, arrow[1] * size), `adjust:${sel.sid}:${sel.path}:${device}:${grip}`);
    }

    // Tabbing to a block selects it.
    function onFocus(e: FocusEvent) {
      const target = e.target as HTMLElement;
      if (!target.matches?.('[data-block]')) return;
      const hit = blockAt(target);
      const now = selectedRef.current;
      if (hit && (now?.sid !== hit.sid || now.path !== hit.path)) select(hit);
    }

    // Forms are drawn as visitors get them; nothing is sent from here.
    const noDrag = (e: Event) => e.preventDefault();
    document.addEventListener('submit', noDrag, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onBlur);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('dragstart', noDrag);
    return () => {
      hold(false);
      end(false);
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('dragstart', noDrag);
      document.removeEventListener('submit', noDrag, true);
    };
  }, [change, commit, guides, hold, post, sectionData, select]);

  return createPortal(
    <>
      <div ref={outline} className={styles.outline} data-arrange-ui="" data-arrange-outline="" hidden>
        {(['right', 'bottom', 'corner'] as const).map((grip) => (
          <button key={grip} type="button" className={styles.handle} data-handle={grip}
            aria-label={{ right: 'Resize width. Arrow keys resize.', bottom: 'Resize height. Arrow keys resize.', corner: 'Resize width and height. Arrow keys resize.' }[grip]} />
        ))}
      </div>
      <div ref={guideX} className={styles.guideX} data-guide="x" hidden aria-hidden="true" />
      <div ref={guideY} className={styles.guideY} data-guide="y" hidden aria-hidden="true" />
      <p className={styles.live} role="status" aria-live="polite">{said}</p>
    </>,
    document.body
  );
}
