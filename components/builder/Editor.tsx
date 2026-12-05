'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowUp,
  ClockCounterClockwise,
  Copy,
  Desktop,
  DeviceMobile,
  DotsSixVertical,
  Eye,
  EyeSlash,
  LockSimple,
  Plus,
  SquaresFour,
  Timer,
  Trash,
  X,
} from '@phosphor-icons/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { layoutControls } from '@/lib/builder/layout';
import { allowedOn } from '@/lib/builder/validate';
import { duplicateSection, insertAfter, insertBefore, moveBefore, moveListItem, moveSection, newSection, removeSection, sectionName, setPath, updateSection } from '@/lib/builder/ops';
import { focusKey, type FieldValue, type PageDoc, type Section, type SectionDefs } from '@/lib/builder/types';
import { KEEP_VERSIONS, type PageVersion } from '@/lib/builder/store';
import type { FromCanvas, ToCanvas } from './Canvas';
import { Field, Segmented, type FieldEnv, type ImageFieldProps } from './Fields';
import TemplateGallery, { type GalleryTemplate } from './TemplateGallery';
import { apiStore, type EditorStore } from './editor-store';
import AskAi, { type AiSetup } from './AskAi';
import styles from './Editor.module.css';

export interface EditorProps {
  pageName: string;
  /** Where the page lives on the site, e.g. "/maker". */
  pagePath: string;
  /** JSON API for this page (GET/PUT/POST/DELETE, see app/api/admin/pages/[key]). */
  api: string;
  /** The preview page shown in the iframe. */
  canvasUrl: string;
  backHref: string;
  defs: SectionDefs;
  initial: {
    draft: PageDoc | null;
    published: PageDoc | null;
    builtIn: PageDoc;
    publishedAt: string | null;
    versions: PageVersion[];
    /** A copy set to go live at scheduledAt (ISO). */
    scheduled?: PageDoc | null;
    scheduledAt?: string | null;
  };
  ImageField: React.ComponentType<ImageFieldProps>;
  linkSuggestions: { href: string; label: string }[];
  /** A line under the Publish button, e.g. how soon the change reaches visitors. */
  publishNote?: string;
  /** The page is not on the site yet (a new page, or one taken off): the original layout is not "live". */
  notLive?: boolean;
  /** The kind of page (piece layout, a policy page, ...): which sections it may have (SectionDef.scope). */
  pageKind?: string;
  /** A menu link dragged on the preview (see Canvas, navMove): save the new order, or say why not. */
  onNavMove?: (nav: string, from: number, to: number) => Promise<string | null>;
  /** A small icon for each section type on the Insert tiles. */
  tileIcon?: (type: string) => React.ReactNode;
  /** Extra controls for the top bar, e.g. a page's own settings. */
  barExtra?: React.ReactNode;
  onPublished?: () => void;
  /** A draft's site look (PageDoc.look) as CSS for the preview. Without it, looks are not shown or kept. */
  lookCss?: (look: Record<string, unknown>) => string;
  /** Ready-made designs this page can switch to (Templates in the top bar). Each loads into the draft. */
  templates?: GalleryTemplate[];
  /** The kinds of business the gallery groups templates into. */
  templateCategories?: { key: string; label: string }[];
  /** Where the page is kept. Missing: the admin API at `api` (publiSH's sandbox keeps it in the tab). */
  store?: EditorStore;
  /** The back link's words (default "Pages"). */
  backLabel?: string;
  /** Show "View page" (default true; publiSH's sandbox has no live page to open). */
  viewLink?: boolean;
  /** Ask AI (components/builder/AskAi.tsx). Missing: no Ask AI button. */
  ai?: AiSetup;
}

// ── Undo history ─────────────────────────────────────────────────────────────────────────────

interface History {
  past: PageDoc[];
  doc: PageDoc;
  future: PageDoc[];
  /** Typing into one field within a second counts as one step. */
  lastKey: string | null;
  lastAt: number;
}

type Act = { t: 'set'; doc: PageDoc; key?: string } | { t: 'apply'; fn: (d: PageDoc) => PageDoc; key?: string } | { t: 'undo' } | { t: 'redo' } | { t: 'reset'; doc: PageDoc };

function history(h: History, a: Act): History {
  switch (a.t) {
    case 'apply': {
      const doc = a.fn(h.doc);
      return doc === h.doc ? h : history(h, { t: 'set', doc, key: a.key });
    }
    case 'set': {
      const now = Date.now();
      if (a.key && a.key === h.lastKey && now - h.lastAt < 1000) return { ...h, doc: a.doc, lastAt: now };
      return { past: [...h.past, h.doc].slice(-100), doc: a.doc, future: [], lastKey: a.key ?? null, lastAt: now };
    }
    case 'undo':
      if (!h.past.length) return h;
      return { past: h.past.slice(0, -1), doc: h.past[h.past.length - 1], future: [h.doc, ...h.future], lastKey: null, lastAt: 0 };
    case 'redo':
      if (!h.future.length) return h;
      return { past: [...h.past, h.doc], doc: h.future[0], future: h.future.slice(1), lastKey: null, lastAt: 0 };
    case 'reset':
      return { past: [], doc: a.doc, future: [], lastKey: null, lastAt: 0 };
  }
}

const same = (a: PageDoc | null, b: PageDoc | null) =>
  JSON.stringify([a?.sections ?? null, a?.look ?? null]) === JSON.stringify([b?.sections ?? null, b?.look ?? null]);
const when = (sqlTime: string) => new Date(sqlTime.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(sqlTime) ? '' : 'Z')).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

type Status = { tone: 'info' | 'ok' | 'error'; text: string } | null;

/** "2026-12-20T17:00:00.000Z" → the value a datetime-local box shows, in the viewer's own time zone. */
function localInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Tomorrow at 9:00 in the viewer's time zone: the first time offered when scheduling. */
function tomorrowMorning(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return localInput(d.toISOString());
}

// ── Section list row ─────────────────────────────────────────────────────────────────────────

function Row({ s, name, selected, locked, onSelect, onToggle }: { s: Section; name: string; selected: boolean; locked: boolean; onSelect: () => void; onToggle: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: s.id });
  return (
    <li ref={setNodeRef} className={styles.row} data-selected={selected || undefined} data-hidden={s.hidden || undefined} data-dragging={isDragging || undefined} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <button type="button" className={styles.grip} {...attributes} {...listeners} aria-label={`Drag to move ${name}. Use space, then the arrow keys.`}>
        <DotsSixVertical size={18} weight="bold" />
      </button>
      <button type="button" className={styles.rowName} onClick={onSelect} aria-current={selected || undefined}>
        <span>{name}</span>
        {s.hidden && <small>Hidden</small>}
      </button>
      {locked ? (
        <span className={styles.lock} title="This page's own part: it can be moved, not hidden or deleted.">
          <LockSimple size={15} aria-label="Fixed part" />
        </span>
      ) : (
        <button type="button" className={styles.iconBtn} onClick={onToggle} aria-label={s.hidden ? `Show ${name}` : `Hide ${name}`} title={s.hidden ? 'Hidden from visitors. Click to show.' : 'Hide from visitors'}>
          {s.hidden ? <EyeSlash size={16} /> : <Eye size={16} />}
        </button>
      )}
    </li>
  );
}

// ── The editor ───────────────────────────────────────────────────────────────────────────────

/**
 * The page editor: the section list on the left, the live page in the middle and the selected
 * section's settings on the right. Changes save as a draft by themselves; Publish shows them to
 * visitors. On a phone the three parts become tabs.
 */
export default function Editor(props: EditorProps) {
  const { defs, initial, api } = props;
  const store = useMemo(() => props.store ?? apiStore(api), [props.store, api]);
  const start = initial.draft ?? initial.published ?? initial.builtIn;
  const [h, dispatch] = useReducer(history, { past: [], doc: start, future: [], lastKey: null, lastAt: 0 });
  const doc = h.doc;
  const [published, setPublished] = useState<PageDoc | null>(initial.published);
  const [versions, setVersions] = useState(initial.versions);
  const [selected, setSelected] = useState<string | null>(null);
  /** Where the Add list puts a section when it was opened from a + on the page. */
  const [addSpot, setAddSpot] = useState<{ before: string | null } | null>(null);
  /** The left panel: the page's sections, or the Insert tiles. */
  const [leftView, setLeftView] = useState<'list' | 'insert'>('list');
  const [view, setView] = useState<'desktop' | 'phone'>('desktop');
  const [tab, setTab] = useState<'sections' | 'page' | 'settings'>('page');
  const [status, setStatus] = useState<Status>(initial.draft && !same(initial.draft, initial.builtIn) ? { tone: 'info', text: 'Draft restored' } : null);
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saving' | 'error'>('idle');
  const [publishing, setPublishing] = useState(false);
  // Dates are shown in the viewer's own time zone, so the History list is only drawn in the browser.
  const [histOpen, setHistOpen] = useState(false);
  const [schedule, setSchedule] = useState<{ doc: PageDoc; at: string } | null>(
    initial.scheduled && initial.scheduledAt ? { doc: initial.scheduled, at: initial.scheduledAt } : null
  );
  const [schedAt, setSchedAt] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [schedError, setSchedError] = useState('');
  const addRef = useRef<HTMLDialogElement>(null);
  const histRef = useRef<HTMLDialogElement>(null);
  const tplRef = useRef<HTMLDialogElement>(null);
  // The gallery is drawn only while open, so its Preview frame never loads in the background.
  const [tplOpen, setTplOpen] = useState(false);
  useEffect(() => {
    const d = tplRef.current;
    if (!d) return;
    const onClose = () => setTplOpen(false);
    d.addEventListener('close', onClose);
    return () => d.removeEventListener('close', onClose);
  }, []);
  const schedRef = useRef<HTMLDialogElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const ready = useRef(false);
  const savedRef = useRef<PageDoc>(start);

  const live = published ?? (props.notLive ? null : initial.builtIn);
  const unpublished = !live || !same(doc, live);
  const stateLabel = !published && props.notLive ? 'Not published yet' : unpublished ? 'Unpublished changes' : 'Published';
  const draftNotScheduled = !!schedule && !same(doc, schedule.doc);
  const sel = doc.sections.find((s) => s.id === selected) ?? null;
  const selDef = sel ? defs[sel.type] : null;

  const commit = useCallback((next: PageDoc, key?: string) => dispatch({ t: 'set', doc: next, key }), []);

  // ── Preview iframe ──
  const docRef = useRef(doc);
  const selRef = useRef(selected);
  const send = useCallback((m: ToCanvas) => frameRef.current?.contentWindow?.postMessage(m, window.location.origin), []);

  useEffect(() => {
    function onMessage(e: MessageEvent<FromCanvas>) {
      if (e.origin !== window.location.origin || e.source !== frameRef.current?.contentWindow) return;
      const m = e.data;
      if (m?.type === 'ready') {
        ready.current = true;
        send({ type: 'doc', doc: docRef.current });
        send({ type: 'css', css: lookCssRef.current(docRef.current) });
        send({ type: 'select', id: selRef.current });
      } else if (m?.type === 'select') {
        setSelected(m.id);
      } else if (m?.type === 'edit') {
        // Applied to the newest doc: several keystrokes can arrive before React re-renders.
        dispatch({ t: 'apply', fn: (d) => updateSection(d, m.id, (s) => ({ ...s, content: setPath(s.content, m.path, m.value) })), key: `${m.id}:${m.path}` });
      } else if (m?.type === 'move') {
        // Dragged on the page (or moved with its up/down buttons). Each move is its own undo step.
        dispatch({ t: 'apply', fn: (d) => moveBefore(d, m.id, m.before) });
        setSelected(m.id);
      } else if (m?.type === 'moveItem') {
        dispatch({ t: 'apply', fn: (d) => moveListItem(d, m.id, m.key, m.from, m.to) });
        setSelected(m.id);
      } else if (m?.type === 'addAt') {
        openAddRef.current({ before: m.before });
      } else if (m?.type === 'insertAt') {
        const type = insertTypeRef.current;
        insertTypeRef.current = null;
        if (type) addRef2.current(type, { before: m.before });
      } else if (m?.type === 'insertCancelled') {
        insertTypeRef.current = null;
      } else if (m?.type === 'navMove') {
        navMoveRef.current(m.nav, m.from, m.to);
      }
    }
    window.addEventListener('message', onMessage);
    // The preview may have loaded (and said ready) before this listener existed, e.g. from cache: ask
    // again. A preview still loading ignores this and says ready by itself once it starts.
    send({ type: 'hello' });
    return () => window.removeEventListener('message', onMessage);
  }, [commit, send]);

  useEffect(() => {
    docRef.current = doc;
    if (ready.current) send({ type: 'doc', doc });
  }, [doc, send]);
  // The draft's site look, shown in the preview only (it reaches visitors when the page is published).
  const lookCssRef = useRef((d: PageDoc) => (d.look && props.lookCss ? props.lookCss(d.look) : ''));
  lookCssRef.current = (d: PageDoc) => (d.look && props.lookCss ? props.lookCss(d.look) : '');
  const lookKey = JSON.stringify(doc.look ?? null);
  useEffect(() => {
    if (ready.current) send({ type: 'css', css: lookCssRef.current(docRef.current) });
  }, [lookKey, send]);
  useEffect(() => {
    selRef.current = selected;
  }, [selected]);

  const selectFromPanel = (id: string | null) => {
    setSelected(id);
    send({ type: 'select', id, scroll: true });
  };
  useEffect(() => {
    // Selection made on the page (or after adding): keep the preview's frame in step.
    if (ready.current) send({ type: 'select', id: selected });
  }, [selected, send]);

  // Desktop view renders the page 1280 wide and scales it down to fit, so it looks as visitors see it.
  const [stage, setStage] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const deviceW = view === 'phone' ? 390 : Math.max(1280, stage.w);
  const scale = stage.w && deviceW > stage.w ? stage.w / deviceW : 1;

  // ── Autosave the draft ──
  useEffect(() => {
    if (same(doc, savedRef.current)) return;
    setSaving('pending');
    const t = setTimeout(async () => {
      setSaving('saving');
      const sent = doc;
      try {
        await store.saveDraft(sent);
        savedRef.current = sent;
        setSaving('idle');
        setStatus({ tone: 'ok', text: 'Draft saved' });
      } catch (e) {
        setSaving('error');
        setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not save the draft' });
      }
    }, 900);
    return () => clearTimeout(t);
  }, [doc, store]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saving !== 'idle') e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saving]);

  // ── Undo / redo keys (outside text boxes, which have their own) ──
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        dispatch({ t: 'undo' });
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        dispatch({ t: 'redo' });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── Section actions ──
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of doc.sections) m.set(s.type, (m.get(s.type) ?? 0) + 1);
    return m;
  }, [doc]);

  /** Adds a section: at `spot` (the + on the page, or a drop from the Insert tiles), else after the selected one. */
  function add(type: string, spot: { before: string | null } | null = addSpot) {
    const s = newSection(defs[type]);
    commit(spot ? insertBefore(doc, spot.before, s) : insertAfter(doc, selected, s));
    setSelected(s.id);
    addRef.current?.close();
    setTab('settings');
    requestAnimationFrame(() => send({ type: 'select', id: s.id, scroll: true }));
  }

  function openAdd(spot: { before: string | null } | null) {
    setAddSpot(spot);
    addRef.current?.showModal();
  }
  // The preview's messages are handled in an effect that is set up once: it reaches these through refs.
  const openAddRef = useRef(openAdd);
  const addRef2 = useRef(add);
  async function navMove(nav: string, from: number, to: number) {
    if (!props.onNavMove) return;
    setStatus({ tone: 'info', text: 'Saving the menu…' });
    const problem = await props.onNavMove(nav, from, to).catch(() => 'Could not save the menu');
    if (problem) {
      setStatus({ tone: 'error', text: problem });
      // Show the menu as it really is again.
      frameRef.current?.contentWindow?.location.reload();
    } else {
      setStatus({ tone: 'ok', text: 'Menu saved. It is on every page now; it is not part of this page’s draft.' });
    }
  }
  const navMoveRef = useRef(navMove);
  useEffect(() => {
    openAddRef.current = openAdd;
    addRef2.current = add;
    navMoveRef.current = navMove;
  });

  /** What may be added to this page, in the order of the Add list. */
  const addable = (['content', 'shop'] as const).map((g) => ({
    group: g,
    defs: Object.values(defs)
      .filter((d) => d.group === g && !d.required && allowedOn(d, props.pageKind))
      .map((d) => ({ def: d, full: !!d.maxPerPage && (counts.get(d.type) ?? 0) >= d.maxPerPage })),
  }));

  // ── Insert tiles: click to add after the selected section, or drag onto the page ──
  const insertTypeRef = useRef<string | null>(null);
  const [insertDrag, setInsertDrag] = useState<{ type: string; label: string; x: number; y: number } | null>(null);

  function startTile(e: React.PointerEvent<HTMLButtonElement>, type: string, label: string) {
    if (e.button !== 0 || e.pointerType === 'touch') return;
    // Dragging needs the page in view; on a phone the parts are tabs, so a tile is click only.
    if (!stageRef.current?.offsetParent) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let active = false;
    const frame = frameRef.current;
    const toPage = (x: number, y: number) => {
      const r = frame?.getBoundingClientRect();
      if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
      return { x: (x - r.left) / scale, y: (y - r.top) / scale };
    };
    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        active = true;
        insertTypeRef.current = type;
      }
      setInsertDrag({ type, label, x: ev.clientX, y: ev.clientY });
      const p = toPage(ev.clientX, ev.clientY);
      send(p ? { type: 'insertDrag', phase: 'move', x: p.x, y: p.y } : { type: 'insertDrag', phase: 'out' });
    };
    const finish = (drop: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onCancel);
      if (!active) return;
      setInsertDrag(null);
      // The click that ends a drag must not also add the tile's section after the selected one.
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 60);
      send({ type: 'insertDrag', phase: drop ? 'drop' : 'cancel' });
      if (!drop) insertTypeRef.current = null;
    };
    const onUp = (ev: PointerEvent) => {
      const p = toPage(ev.clientX, ev.clientY);
      if (p) send({ type: 'insertDrag', phase: 'move', x: p.x, y: p.y });
      finish(!!p);
    };
    const onCancel = () => finish(false);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && active) {
        ev.preventDefault();
        finish(false);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onCancel);
  }

  function patchSel(fn: (s: Section) => Section, key?: string) {
    if (sel) commit(updateSection(doc, sel.id, fn), key);
  }

  const index = sel ? doc.sections.indexOf(sel) : -1;
  const locked = !!selDef?.required;
  const canDuplicate = sel && selDef && !locked && !(selDef.maxPerPage && (counts.get(sel.type) ?? 0) >= selDef.maxPerPage);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const from = doc.sections.findIndex((s) => s.id === e.active.id);
    const to = doc.sections.findIndex((s) => s.id === e.over!.id);
    commit(moveSection(doc, from, to));
  }

  // ── Publish, discard, history ──
  async function publish() {
    setPublishing(true);
    setStatus({ tone: 'info', text: 'Publishing…' });
    try {
      const json = { data: await store.publish(doc) };
      if (doc.look) {
        // The look is now the site style; the page itself keeps none. The preview reloads in the new style.
        const { look: _applied, ...rest } = doc;
        void _applied;
        dispatch({ t: 'reset', doc: rest });
        setPublished(rest);
        savedRef.current = rest;
        frameRef.current?.contentWindow?.location.reload();
        setSaving('idle');
        if (json.data?.versions) setVersions(json.data.versions);
        setStatus({ tone: 'ok', text: props.publishNote ? `Published, with the new site style. ${props.publishNote}` : 'Published, with the new site style.' });
        props.onPublished?.();
        return;
      }
      setPublished(doc);
      props.onPublished?.();
      savedRef.current = doc;
      setSaving('idle');
      if (json.data?.versions) setVersions(json.data.versions);
      const note = schedule ? `Your scheduled version still replaces it on ${when(schedule.at)}.` : props.publishNote;
      setStatus({ tone: schedule ? 'info' : 'ok', text: note ? `Published. ${note}` : 'Published.' });
    } catch (e) {
      setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not publish' });
    } finally {
      setPublishing(false);
    }
  }

  // ── Schedule: a checked copy of the draft that goes live by itself at a set time ──
  function openSchedule() {
    setSchedError('');
    setSchedAt(schedule ? localInput(schedule.at) : tomorrowMorning());
    schedRef.current?.showModal();
  }

  async function saveSchedule(e: React.FormEvent) {
    e.preventDefault();
    const ms = Date.parse(schedAt);
    if (!Number.isFinite(ms)) {
      setSchedError('Pick a date and time.');
      return;
    }
    setScheduling(true);
    setSchedError('');
    try {
      const json = { data: await store.schedule(doc, new Date(ms).toISOString()) };
      setSchedule({ doc, at: json.data.scheduledAt });
      schedRef.current?.close();
      setStatus({ tone: 'ok', text: `Scheduled for ${when(json.data.scheduledAt)}. Visitors see this version then.` });
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : 'Could not schedule');
    } finally {
      setScheduling(false);
    }
  }

  async function cancelScheduled() {
    if (!window.confirm('Cancel the scheduled version? Your draft stays as it is.')) return;
    setScheduling(true);
    const ok = await store.unschedule().then(() => true, () => false);
    setScheduling(false);
    if (!ok) {
      setSchedError('Could not cancel the schedule');
      return;
    }
    setSchedule(null);
    schedRef.current?.close();
    setStatus({ tone: 'ok', text: 'Schedule cancelled.' });
  }

  async function discard() {
    const back = live ?? initial.builtIn;
    const ask = live
      ? 'Throw away the changes you have not published? The page goes back to what visitors see now.'
      : 'Throw away your changes? The page goes back to how it started.';
    if (!window.confirm(ask)) return;
    if (!(await store.discard().then(() => true, () => false))) {
      setStatus({ tone: 'error', text: 'Could not discard the draft' });
      return;
    }
    savedRef.current = back;
    dispatch({ t: 'reset', doc: back });
    setSaving('idle');
    setSelected(null);
    setStatus({ tone: 'ok', text: 'Changes discarded' });
  }

  async function loadVersion(id: number | 'builtin') {
    let next: PageDoc | null = id === 'builtin' ? initial.builtIn : null;
    if (id !== 'builtin') {
      next = await store.version(id).catch(() => null);
    }
    histRef.current?.close();
    if (!next) {
      setStatus({ tone: 'error', text: 'Could not load that version' });
      return;
    }
    commit(next);
    setSelected(null);
    setStatus({ tone: 'info', text: 'Loaded into your draft. Publish to make it live, or Undo.' });
  }

  function applyTemplate(t: GalleryTemplate) {
    // Undo brings the page back; visitors see nothing until Publish, and History keeps every published copy.
    const changed = doc.sections.length > 0 && !same(doc, live ?? initial.builtIn);
    if (changed && !window.confirm(`Replace your unpublished changes with the ${t.label} template? You can Undo.`)) return;
    commit(structuredClone(t.doc));
    tplRef.current?.close();
    setSelected(null);
    setStatus({
      tone: 'info',
      text: t.doc.look
        ? `${t.label} template loaded, with its colours and fonts. Both go live when you publish. Undo goes back.`
        : `${t.label} template loaded. Change any words or photos, then Publish. Undo goes back.`,
    });
  }

  const env: FieldEnv = { ImageField: props.ImageField, linkSuggestions: props.linkSuggestions, folder: `page-${props.pagePath.replace(/\W+/g, '-') || 'home'}` };
  const saveLabel = saving === 'pending' || saving === 'saving' ? 'Saving…' : status?.text;

  const names = Object.fromEntries(doc.sections.map((s) => [s.id, sectionName(s, defs)]));

  return (
    <div className={styles.editor} data-tab={tab}>
      {/* ── Top bar ── */}
      <header className={styles.bar}>
        <Link href={props.backHref} className={styles.back}>
          <ArrowLeft size={14} aria-hidden="true" /> {props.backLabel ?? 'Pages'}
        </Link>
        <h1 className={styles.pageName}>
          {props.pageName}
          <span className={styles.state} data-unpublished={unpublished || undefined}>{stateLabel}</span>
        </h1>
        <div className={styles.viewSwitch} role="group" aria-label="Preview size">
          <button type="button" className={styles.iconBtn} aria-pressed={view === 'desktop'} onClick={() => setView('desktop')} aria-label="Computer view">
            <Desktop size={18} />
          </button>
          <button type="button" className={styles.iconBtn} aria-pressed={view === 'phone'} onClick={() => setView('phone')} aria-label="Phone view">
            <DeviceMobile size={18} />
          </button>
        </div>
        {props.barExtra}
        <div className={styles.barTools}>
          <button type="button" className={styles.iconBtn} onClick={() => dispatch({ t: 'undo' })} disabled={!h.past.length} aria-label="Undo">
            <ArrowUUpLeft size={18} />
          </button>
          <button type="button" className={styles.iconBtn} onClick={() => dispatch({ t: 'redo' })} disabled={!h.future.length} aria-label="Redo">
            <ArrowUUpRight size={18} />
          </button>
          {!!props.templates?.length && (
            <button type="button" className={styles.iconBtn} onClick={() => { setTplOpen(true); tplRef.current?.showModal(); }} aria-label="Templates" aria-haspopup="dialog" title="Templates">
              <SquaresFour size={18} />
            </button>
          )}
          {props.ai && (
            <AskAi
              ai={props.ai}
              doc={doc}
              kind={props.pageKind}
              selected={(() => {
                const sec = selected ? doc.sections.find((x) => x.id === selected) : undefined;
                return sec ? { id: sec.id, name: sectionName(sec, defs) } : null;
              })()}
              onResult={(next, summary) => {
                commit(next);
                setStatus({ tone: 'info', text: `${summary} It is in your draft; Undo takes it back.` });
              }}
            />
          )}
          <button type="button" className={styles.iconBtn} onClick={() => {
              setHistOpen(true);
              histRef.current?.showModal();
            }} aria-label="History">
            <ClockCounterClockwise size={18} />
          </button>
        </div>
        <span className={styles.status} data-tone={saving === 'error' ? 'error' : status?.tone} role="status" aria-live="polite">{saveLabel}</span>
        <div className={styles.barActions}>
          {props.viewLink !== false && (published || !props.notLive) && (
            <a href={props.pagePath} target="_blank" rel="noreferrer" className={styles.ghost}>View page</a>
          )}
          {!same(doc, live ?? initial.builtIn) && (
            <button type="button" className={styles.ghost} onClick={discard}>Discard</button>
          )}
          <button
            type="button"
            className={styles.ghost}
            data-scheduled={schedule ? '' : undefined}
            onClick={openSchedule}
            aria-haspopup="dialog"
            title={schedule ? `Goes live ${when(schedule.at)}` : 'Publish at a set time'}
          >
            <Timer size={15} aria-hidden="true" /> {schedule ? 'Scheduled' : 'Schedule'}
          </button>
          <button type="button" className={styles.primary} onClick={publish} disabled={publishing || !unpublished}>
            Publish
          </button>
        </div>
      </header>

      {/* Phone: one part at a time. */}
      <nav className={styles.tabs} aria-label="Editor parts">
        {(['sections', 'page', 'settings'] as const).map((t) => (
          <button key={t} type="button" className={styles.tab} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t === 'sections' ? 'Sections' : t === 'page' ? 'Page' : 'Settings'}
          </button>
        ))}
      </nav>

      {/* ── Section list ── */}
      <aside className={`${styles.panel} ${styles.left}`} aria-label="Sections">
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Sections</h2>
          <button type="button" className={styles.secondary} onClick={() => openAdd(null)}>
            <Plus size={14} aria-hidden="true" /> Add
          </button>
        </div>
        {doc.look && props.lookCss && (
          <div className={styles.lookNote} role="note">
            <p>This draft also changes the <strong>site style</strong>: colours, fonts and buttons on every page, when you publish.</p>
            <button type="button" className={styles.secondary} onClick={() => {
                const { look: _dropped, ...rest } = doc;
                void _dropped;
                commit(rest);
                setStatus({ tone: 'info', text: 'Keeping the current site style. Undo brings the template’s style back.' });
              }}>Keep the current style</button>
          </div>
        )}
        <div className={styles.leftSwitch} role="group" aria-label="Left panel">
          <button type="button" aria-pressed={leftView === 'list'} onClick={() => setLeftView('list')}>On this page</button>
          <button type="button" aria-pressed={leftView === 'insert'} onClick={() => setLeftView('insert')}>Insert</button>
        </div>
        {leftView === 'list' ? (
          <>
        <DndContext id="page-sections" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={doc.sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <ol className={styles.rows}>
              {doc.sections.map((s) => (
                <Row
                  key={s.id}
                  s={s}
                  name={names[s.id]}
                  selected={s.id === selected}
                  locked={!!defs[s.type]?.required}
                  onSelect={() => {
                    selectFromPanel(s.id);
                    setTab('settings');
                  }}
                  onToggle={() => commit(updateSection(doc, s.id, (x) => ({ ...x, hidden: !x.hidden })))}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
        {doc.sections.length === 0 && <p className={styles.help}>No sections yet. Add one to start.</p>}
        <p className={styles.help}>Drag to reorder, here or on the page itself. Hidden sections stay here but visitors do not see them.</p>
          </>
        ) : (
        <section className={styles.insert} aria-label="Insert">
          <p className={styles.help}>Click to add after the selected section, or drag onto the page where you want it.</p>
          {addable.map(({ group, defs: list }) => (
            <div key={group} className={styles.tileGroup}>
              <h3 className={styles.groupTitle}>{group === 'content' ? 'Your words and photos' : 'From your shop'}</h3>
              <ul className={styles.tiles}>
                {list.map(({ def: d, full }) => (
                  <li key={d.type}>
                    <button
                      type="button"
                      className={styles.tile}
                      disabled={full}
                      title={full ? 'Already on this page.' : d.description}
                      onClick={() => add(d.type, null)}
                      onPointerDown={(e) => startTile(e, d.type, d.label)}
                    >
                      {props.tileIcon?.(d.type)}
                      <span>{d.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
        )}
      </aside>

      {/* ── Live page ── */}
      <div className={styles.stage} ref={stageRef}>
        <div
          className={styles.device}
          data-view={view}
          style={{ width: deviceW, height: stage.h ? stage.h / scale - (view === 'phone' ? 48 / scale : 0) : '100%', transform: `scale(${scale})` }}
        >
          <iframe ref={frameRef} src={props.canvasUrl} title={`${props.pageName}, preview`} className={styles.frame} />
        </div>
        {insertDrag && <div className={styles.stageCover} aria-hidden="true" />}
      </div>
      {insertDrag && (
        <div className={styles.tileGhost} aria-hidden="true" style={{ transform: `translate(${insertDrag.x + 14}px, ${insertDrag.y + 14}px)` }}>
          {insertDrag.label}
        </div>
      )}

      {/* ── Settings ── */}
      <aside className={`${styles.panel} ${styles.right}`} aria-label="Section settings">
        {!sel || !selDef ? (
          <div className={styles.none}>
            <p>Click a section on the page, or in the list, to change it.</p>
            <p className={styles.help}>You can also click any text on the page and type, or drag a section by its name tag (or an empty part of it) to move it.</p>
          </div>
        ) : (
          <>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>{selDef.label}</h2>
              <button type="button" className={styles.iconBtn} onClick={() => selectFromPanel(null)} aria-label="Close settings">
                <X size={16} />
              </button>
            </div>
            <div className={styles.secTools}>
              <button type="button" className={styles.iconBtn} onClick={() => commit(moveSection(doc, index, index - 1))} disabled={index <= 0} aria-label="Move up"><ArrowUp size={16} /></button>
              <button type="button" className={styles.iconBtn} onClick={() => commit(moveSection(doc, index, index + 1))} disabled={index >= doc.sections.length - 1} aria-label="Move down"><ArrowDown size={16} /></button>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={!canDuplicate}
                aria-label="Duplicate"
                title={canDuplicate ? 'Duplicate' : 'A page can have only one of these'}
                onClick={() => {
                  const r = duplicateSection(doc, sel.id);
                  commit(r.doc);
                  if (r.id) setSelected(r.id);
                }}
              >
                <Copy size={16} />
              </button>
              <button type="button" className={styles.iconBtn} onClick={() => patchSel((s) => ({ ...s, hidden: !s.hidden }))} aria-label={sel.hidden ? 'Show' : 'Hide'} disabled={locked}>
                {sel.hidden ? <EyeSlash size={16} /> : <Eye size={16} />}
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.danger}`}
                aria-label="Delete section"
                disabled={locked}
                onClick={() => {
                  if (!window.confirm(`Delete “${names[sel.id]}”? You can Undo.`)) return;
                  commit(removeSection(doc, sel.id));
                  setSelected(null);
                }}
              >
                <Trash size={16} />
              </button>
            </div>
            {sel.hidden && <p className={styles.note}>Hidden: visitors do not see this section.</p>}
            {locked && <p className={styles.note}>This is the page&rsquo;s own part. You can move it and add sections around it; it cannot be hidden or deleted.</p>}
            {selDef.group === 'shop' && <p className={styles.note}>Shows live shop information. Change the words and layout here; the pieces and menus come from the rest of the admin.</p>}

            {selDef.fields.length > 0 && (
              <section className={styles.group} aria-label="Content">
                <h3 className={styles.groupTitle}>Content</h3>
                {selDef.fields.map((f) => (
                  <Field
                    key={`${sel.id}-${f.key}`}
                    def={f}
                    value={sel.content[f.key]}
                    env={env}
                    // A new photo starts centred again.
                    onChange={(v: FieldValue) => patchSel((s) => ({ ...s, content: { ...s.content, [f.key]: v, ...(f.kind === 'image' ? { [focusKey(f.key)]: '' } : {}) } }), `${sel.id}:${f.key}`)}
                    focus={sel.content[focusKey(f.key)]}
                    onFocus={(v) => patchSel((s) => ({ ...s, content: { ...s.content, [focusKey(f.key)]: v } }), `${sel.id}:${focusKey(f.key)}`)}
                  />
                ))}
              </section>
            )}

            <section className={styles.group} aria-label="Layout">
              <h3 className={styles.groupTitle}>Layout</h3>
              {layoutControls(selDef).map((c) => (
                <Segmented
                  key={`${sel.id}-${c.key}`}
                  label={c.label}
                  help={c.help}
                  value={sel.layout[c.key] ?? c.fallback}
                  options={c.options}
                  onChange={(v) => patchSel((s) => ({ ...s, layout: { ...s.layout, [c.key]: v } }))}
                />
              ))}
            </section>
          </>
        )}
      </aside>

      {/* ── Add a section ── */}
      <dialog ref={addRef} className={styles.dialog} aria-labelledby="add-title" onClose={() => setAddSpot(null)}>
        <div className={styles.dialogHead}>
          <h2 id="add-title" className={styles.panelTitle}>Add a section</h2>
          <button type="button" className={styles.iconBtn} onClick={() => addRef.current?.close()} aria-label="Close"><X size={16} /></button>
        </div>
        <p className={styles.help}>
          {addSpot
            ? addSpot.before
              ? `It goes before “${names[addSpot.before]}”.`
              : 'It goes at the end of the page.'
            : selected
              ? `It goes after “${names[selected]}”.`
              : 'It goes at the end of the page.'}
        </p>
        {addable.map(({ group, defs: list }) => (
          <section key={group} className={styles.addGroup}>
            <h3 className={styles.groupTitle}>{group === 'content' ? 'Your words and photos' : 'From your shop'}</h3>
            <ul className={styles.addList}>
              {list.map(({ def: d, full }) => (
                <li key={d.type}>
                  <button type="button" className={styles.addItem} onClick={() => add(d.type)} disabled={full}>
                    <strong>{d.label}</strong>
                    <span>{full ? 'Already on this page.' : d.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </dialog>

      {/* ── History ── */}
      <dialog ref={histRef} className={styles.dialog} aria-labelledby="hist-title">
        <div className={styles.dialogHead}>
          <h2 id="hist-title" className={styles.panelTitle}>History</h2>
          <button type="button" className={styles.iconBtn} onClick={() => histRef.current?.close()} aria-label="Close"><X size={16} /></button>
        </div>
        <p className={styles.help}>Every time you publish, a copy is kept (the last {KEEP_VERSIONS}). Loading one puts it in your draft; visitors see it only after you publish.</p>
        <ul className={styles.versions}>
          {histOpen && versions.map((v, i) => (
            <li key={v.id}>
              <span>{when(v.createdAt)}{i === 0 && published ? ' (live now)' : ''}</span>
              <button type="button" className={styles.secondary} onClick={() => loadVersion(v.id)}>Load</button>
            </li>
          ))}
          <li>
            <span>The original layout</span>
            <button type="button" className={styles.secondary} onClick={() => loadVersion('builtin')}>Load</button>
          </li>
        </ul>
      </dialog>

      {/* ── Templates ── */}
      {!!props.templates?.length && (
        <dialog ref={tplRef} className={`${styles.dialog} ${styles.tplDialog}`} aria-labelledby="tpl-title">
          {tplOpen && (
            <TemplateGallery
              templates={props.templates}
              categories={props.templateCategories ?? []}
              previewUrl={(key) => `${props.canvasUrl}?template=${encodeURIComponent(key)}`}
              onUse={applyTemplate}
              onClose={() => tplRef.current?.close()}
            />
          )}
        </dialog>
      )}

      {/* ── Schedule ── */}
      <dialog ref={schedRef} className={styles.dialog} aria-labelledby="sched-title">
        <form onSubmit={saveSchedule} className={styles.schedForm} noValidate>
          <div className={styles.dialogHead}>
            <h2 id="sched-title" className={styles.panelTitle}>Schedule</h2>
            <button type="button" className={styles.iconBtn} onClick={() => schedRef.current?.close()} aria-label="Close"><X size={16} /></button>
          </div>
          {schedule ? (
            <>
              <p className={styles.note}>
                The scheduled version goes live on <strong>{when(schedule.at)}</strong> and replaces what visitors see then, even if you publish other changes before that.
              </p>
              {draftNotScheduled && <p className={styles.note}>Your draft has changes that are not in the scheduled version. Save the schedule again to include them.</p>}
            </>
          ) : (
            <p className={styles.help}>Your draft, as it is now, goes live by itself at the time you pick. You can keep editing; later changes are not included unless you schedule again.</p>
          )}
          <div className={styles.field}>
            <label htmlFor="sched-at" className={styles.label}>Goes live on</label>
            <input id="sched-at" type="datetime-local" className={styles.input} value={schedAt} onChange={(e) => setSchedAt(e.target.value)} />
            <p className={styles.help}>Your own time zone.</p>
          </div>
          {schedError && <p className={styles.schedError} role="alert">{schedError}</p>}
          <div className={styles.schedActions}>
            <button type="submit" className={styles.primary} disabled={scheduling}>
              {schedule ? (draftNotScheduled ? 'Schedule this draft instead' : 'Change the time') : 'Schedule'}
            </button>
            {schedule && <button type="button" className={styles.secondary} onClick={cancelScheduled} disabled={scheduling}>Cancel the schedule</button>}
          </div>
        </form>
      </dialog>
    </div>
  );
}
