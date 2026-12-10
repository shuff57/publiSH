'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowUp,
  Browser,
  CaretDown,
  CheckCircle,
  ClockCounterClockwise,
  Copy,
  Desktop,
  DeviceMobile,
  DotsSixVertical,
  DotsThree,
  Eye,
  EyeSlash,
  LockSimple,
  PencilSimple,
  Plus,
  SquaresFour,
  Stack,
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
import { focusKey, type FieldValue, type PageCheck, type PageDoc, type Section, type SectionDefs } from '@/lib/builder/types';
import { KEEP_VERSIONS, type PageVersion } from '@/lib/builder/store';
import type { FromCanvas, ToCanvas } from './Canvas';
import { altKeyFor, Field, Segmented, type FieldEnv, type ImageFieldProps } from './Fields';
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
  /** A small icon for each Add tile: a section type, or "type:starter" for one of its starters. */
  tileIcon?: (tile: string) => React.ReactNode;
  /** After Publish, with the page as published (a look in it has just become the site style). */
  onPublished?: (doc: PageDoc) => void;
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
  /** The site's own side panels (its pages, style, menus...), after Add and Sections in the rail. */
  panels?: EditorPanel[];
  /** The panel open when the editor starts (default "sections"); also from ?panel= on the address. */
  initialPanel?: string;
  /** The panel the page name in the top bar opens, e.g. the site's list of pages. */
  titlePanel?: string;
  /** Extra entries for the More menu, e.g. a page's own settings. */
  moreItems?: { label: string; icon?: React.ReactNode; onSelect: () => void }[];
  /** Pixels above the editor kept for the host's own strip (publiSH's sandbox banner). Default 0: full screen. */
  top?: number;
  /**
   * What to check on the page (the site knows its sections): shown in a Checks panel, and the "fix"
   * ones again before Publish, which then asks whether to publish anyway. Missing: no Checks panel.
   */
  checks?: (doc: PageDoc) => PageCheck[];
  /** Filled with the panel context after each render, for the host's own dialogs (e.g. page settings). */
  contextRef?: React.RefObject<PanelContext | null>;
}

/** What a site's own panel gets from the editor. */
export interface PanelContext {
  doc: PageDoc;
  /** Changes the draft (one undo step; the same key within a second is one step). */
  commit: (doc: PageDoc, key?: string) => void;
  /** Saves the draft now. False when it could not be saved (the editor says why). */
  flush: () => Promise<boolean>;
  /** Saves the draft, then goes to another address in the admin. */
  go: (href: string) => void;
  /** Loads the preview again, e.g. after the menus changed. */
  reloadPreview: () => void;
  say: (tone: 'info' | 'ok' | 'error', text: string) => void;
}

export interface EditorPanel {
  id: string;
  label: string;
  icon: React.ReactNode;
  render: (ctx: PanelContext) => React.ReactNode;
  /** A dot on the panel's button, e.g. "this draft changes the site style". */
  dot?: (doc: PageDoc) => boolean;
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
 * The page editor, one screen for the whole site: a rail of panels on the left (Add, Sections and
 * the site's own: its pages, style and menus), the live page in the middle, and the selected
 * section's settings on the right (only while one is selected). Changes save as a draft by
 * themselves; Publish shows them to visitors. On a phone the parts become tabs.
 */
export default function Editor(props: EditorProps) {
  const { defs, initial, api } = props;
  const router = useRouter();
  const store = useMemo(() => props.store ?? apiStore(api), [props.store, api]);
  const start = initial.draft ?? initial.published ?? initial.builtIn;
  const [h, dispatch] = useReducer(history, { past: [], doc: start, future: [], lastKey: null, lastAt: 0 });
  const doc = h.doc;
  const [published, setPublished] = useState<PageDoc | null>(initial.published);
  const [versions, setVersions] = useState(initial.versions);
  const [selected, setSelected] = useState<string | null>(null);
  /** Where Add puts a section when it was opened from a + on the page. */
  const [addSpot, setAddSpot] = useState<{ before: string | null } | null>(null);
  const extraPanels = props.panels ?? [];
  const panelIds = ['add', 'sections', ...extraPanels.map((p) => p.id), ...(props.checks ? ['checks'] : [])];
  const firstPanel = props.initialPanel && panelIds.includes(props.initialPanel) ? props.initialPanel : 'sections';
  /** The open side panel on a computer (null: closed, the page gets the room). */
  const [panel, setPanel] = useState<string | null>(firstPanel);
  /** The part shown on a phone: the page, the selected section's settings, or a panel. */
  const [tab, setTab] = useState<string>(props.initialPanel && panelIds.includes(props.initialPanel) ? props.initialPanel : 'page');
  const [view, setView] = useState<'desktop' | 'phone'>('desktop');
  const [status, setStatus] = useState<Status>(initial.draft && !same(initial.draft, initial.builtIn) ? { tone: 'info', text: 'Draft restored' } : null);
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saving' | 'error'>('idle');
  const [publishing, setPublishing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Dates are shown in the viewer's own time zone, so the History list is only drawn in the browser.
  const [histOpen, setHistOpen] = useState(false);
  const [schedule, setSchedule] = useState<{ doc: PageDoc; at: string } | null>(
    initial.scheduled && initial.scheduledAt ? { doc: initial.scheduled, at: initial.scheduledAt } : null
  );
  const [schedAt, setSchedAt] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [schedError, setSchedError] = useState('');
  const histRef = useRef<HTMLDialogElement>(null);
  const preflightRef = useRef<HTMLDialogElement>(null);
  const tplRef = useRef<HTMLDialogElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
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

  /** Opens a side panel (on a phone: its tab). */
  const show = useCallback((id: string) => {
    setPanel(id);
    setTab(id);
  }, []);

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
  // Publish and Discard clear the stored draft, so a draft save must never land after them: Publish
  // waits for a save on its way, none starts while it runs, and a save that finishes after one of
  // them (the epoch moved on) changes nothing here.
  const inflight = useRef<Promise<void> | null>(null);
  const epoch = useRef(0);
  /** No draft save starts while Publish or Discard runs. */
  const holdSaves = useRef(false);
  /** Saves `d` as the draft. True when nothing replaced the draft meanwhile (Publish, Discard). */
  const saveNow = useCallback(
    async (d: PageDoc) => {
      const mine = epoch.current;
      const p = store.saveDraft(d);
      inflight.current = p;
      try {
        await p;
      } finally {
        if (inflight.current === p) inflight.current = null;
      }
      return mine === epoch.current;
    },
    [store]
  );
  /** Waits for a draft save already on its way (its failure is reported by whoever started it). */
  const settle = async () => {
    if (inflight.current) await inflight.current.catch(() => {});
  };

  useEffect(() => {
    if (same(doc, savedRef.current)) return;
    setSaving('pending');
    const t = setTimeout(async () => {
      // Publish may have finished while this waited: it already stored this very page, so a draft
      // save now would only replace "Published." with "Draft saved" and leave a needless draft.
      if (holdSaves.current || same(doc, savedRef.current)) return;
      setSaving('saving');
      const sent = doc;
      try {
        if (!(await saveNow(sent))) return;
        savedRef.current = sent;
        setSaving('idle');
        setStatus({ tone: 'ok', text: 'Draft saved' });
      } catch (e) {
        setSaving('error');
        setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not save the draft' });
      }
    }, 900);
    return () => clearTimeout(t);
  }, [doc, saveNow]);

  /** Saves the draft now, without waiting for the autosave: before going to another page. */
  const flush = useCallback(async () => {
    if (inflight.current) await inflight.current.catch(() => {});
    const d = docRef.current;
    if (same(d, savedRef.current)) return true;
    setSaving('saving');
    try {
      if (await saveNow(d)) {
        savedRef.current = d;
        setSaving('idle');
      }
      return true;
    } catch (e) {
      setSaving('error');
      setStatus({ tone: 'error', text: `${e instanceof Error ? e.message : 'Could not save the draft'}. Stay on this page and try again.` });
      return false;
    }
  }, [saveNow]);

  /** Leaves the editor for another address in the same app, once the draft is safe. */
  const go = useCallback(
    async (href: string) => {
      if (await flush()) router.push(href);
    },
    [flush, router]
  );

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

  // ── More menu: closes on Escape, on a click outside, or once something in it is picked ──
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMoreOpen(false);
      moreRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    // The first entry shown (some are only for narrow screens).
    [...(moreRef.current?.querySelectorAll<HTMLElement>('[data-more-list] > *') ?? [])].find((el) => el.offsetParent)?.focus();
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);
  const pick = (fn: () => void) => () => {
    setMoreOpen(false);
    fn();
  };

  // ── Section actions ──
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of doc.sections) m.set(s.type, (m.get(s.type) ?? 0) + 1);
    return m;
  }, [doc]);

  /**
   * Adds a section: at `spot` (the + on the page, or a drop on the page), else after the selected one.
   * `tile` is a section type, or "type:starter" for one of its starters (SectionDef.starters).
   */
  function add(tile: string, spot: { before: string | null } | null = addSpot) {
    const [type, starter] = tile.split(':');
    if (!defs[type]) return;
    const s = newSection(defs[type], starter);
    commit(spot ? insertBefore(doc, spot.before, s) : insertAfter(doc, selected, s));
    setSelected(s.id);
    setAddSpot(null);
    // The new section's settings open on the right; the list shows where it went.
    setPanel('sections');
    setTab('settings');
    requestAnimationFrame(() => send({ type: 'select', id: s.id, scroll: true }));
  }

  /** The one way to add: the Add panel, remembering a spot picked with a + on the page. */
  function openAdd(spot: { before: string | null } | null) {
    setAddSpot(spot);
    show('add');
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

  /** What may be added to this page, in the order of the Add panel. */
  const addable = (['content', 'shop'] as const)
    .map((g) => ({
      group: g,
      defs: Object.values(defs)
        .filter((d) => d.group === g && !d.required && allowedOn(d, props.pageKind))
        .flatMap((d) => {
          const full = !!d.maxPerPage && (counts.get(d.type) ?? 0) >= d.maxPerPage;
          // A section's starters follow it as tiles of their own ("People" after "Columns").
          return [
            { key: d.type, label: d.label, description: d.description, full },
            ...(d.starters ?? []).map((st) => ({ key: `${d.type}:${st.id}`, label: st.label, description: st.description, full })),
          ];
        }),
    }))
    .filter((g) => g.defs.length > 0);

  // ── Add panel: click to add, or drag onto the page ──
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
    const sent = doc;
    let ok = false;
    holdSaves.current = true;
    setPublishing(true);
    setStatus({ tone: 'info', text: 'Publishing…' });
    try {
      await settle();
      epoch.current++;
      const json = { data: await store.publish(sent) };
      ok = true;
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
        props.onPublished?.(doc);
        return;
      }
      setPublished(doc);
      props.onPublished?.(doc);
      savedRef.current = doc;
      setSaving('idle');
      if (json.data?.versions) setVersions(json.data.versions);
      const note = schedule ? `Your scheduled version still replaces it on ${when(schedule.at)}.` : props.publishNote;
      setStatus({ tone: schedule ? 'info' : 'ok', text: note ? `Published. ${note}` : 'Published.' });
    } catch (e) {
      setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not publish' });
    } finally {
      holdSaves.current = false;
      setPublishing(false);
      // Changes made while it published (or kept when it failed) still need saving as the draft.
      if (!same(docRef.current, ok ? sent : savedRef.current)) void flush();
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
    holdSaves.current = true;
    await settle();
    epoch.current++;
    const done = await store.discard().then(() => true, () => false);
    holdSaves.current = false;
    if (!done) {
      setStatus({ tone: 'error', text: 'Could not discard the draft' });
      if (!same(docRef.current, savedRef.current)) void flush();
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
      text:
        (t.doc.look
          ? `${t.label} template loaded, with its colours and fonts. Both go live when you publish. Undo goes back.`
          : `${t.label} template loaded. Change any words or photos, then Publish. Undo goes back.`) + (t.note ? ` ${t.note}` : ''),
    });
  }

  const env: FieldEnv = { ImageField: props.ImageField, linkSuggestions: props.linkSuggestions, folder: `page-${props.pagePath.replace(/\W+/g, '-') || 'home'}` };
  const saveLabel = saving === 'pending' || saving === 'saving' ? 'Saving…' : status?.text;

  const names = Object.fromEntries(doc.sections.map((s) => [s.id, sectionName(s, defs)]));
  const changedFromLive = !same(doc, live ?? initial.builtIn);
  const panelCtx: PanelContext = {
    doc,
    commit,
    flush,
    go: (href) => void go(href),
    reloadPreview: () => frameRef.current?.contentWindow?.location.reload(),
    say: (tone, text) => setStatus({ tone, text }),
  };
  const { contextRef } = props;
  useEffect(() => {
    if (contextRef) contextRef.current = panelCtx;
  });
  const found = useMemo(() => props.checks?.(doc) ?? [], [props, doc]);
  const fixes = found.filter((c) => c.level === 'fix');
  /** Opens a check's section (or its own fix), from the Checks panel or the note before Publish. */
  const openCheck = (c: PageCheck) => {
    preflightRef.current?.close();
    if (c.section) {
      selectFromPanel(c.section);
      setTab('settings');
    } else c.fix?.run();
  };
  /** Publish, after saying what still needs fixing (never blocks: "Publish anyway" goes ahead). */
  const askPublish = () => {
    if (fixes.length) preflightRef.current?.showModal();
    else void publish();
  };
  const checkList = (list: PageCheck[]) => (
    <ul className={styles.checks}>
      {list.map((c) => (
        <li key={c.id} data-level={c.level}>
          <span className={styles.checkText}>
            <strong>{c.level === 'fix' ? 'Fix' : 'Tip'}</strong> {c.text}
          </span>
          {(c.section || c.fix) && (
            <button type="button" className={styles.secondary} onClick={() => openCheck(c)}>
              {c.fix && !c.section ? c.fix.label : 'Show me'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );

  const rail: { id: string; label: string; icon: React.ReactNode; dot?: boolean }[] = [
    { id: 'add', label: 'Add', icon: <Plus size={20} aria-hidden="true" /> },
    { id: 'sections', label: 'Sections', icon: <Stack size={20} aria-hidden="true" /> },
    ...extraPanels.map((p) => ({ id: p.id, label: p.label, icon: p.icon, dot: p.dot?.(doc) })),
    ...(props.checks ? [{ id: 'checks', label: 'Checks', icon: <CheckCircle size={20} aria-hidden="true" />, dot: fixes.length > 0 }] : []),
  ];
  const titlePanel = props.titlePanel && panelIds.includes(props.titlePanel) ? props.titlePanel : null;
  // A phone shows one part: the page, the selected section's settings, or a side panel.
  const phonePart = tab === 'page' ? 'stage' : tab === 'settings' ? 'right' : 'left';
  const where = addSpot
    ? addSpot.before
      ? `It goes before “${names[addSpot.before]}”.`
      : 'It goes at the end of the page.'
    : selected
      ? `It goes after “${names[selected]}”.`
      : 'It goes at the end of the page.';

  return (
    <div
      className={styles.editor}
      data-panel={panel ? undefined : 'none'}
      data-settings={sel ? '' : undefined}
      data-phone={phonePart}
      style={props.top ? ({ '--editor-top': `${props.top}px` } as React.CSSProperties) : undefined}
    >
      {/* ── Top bar ── */}
      <header className={styles.bar}>
        <Link
          href={props.backHref}
          className={styles.back}
          aria-label={`Back to ${props.backLabel ?? 'Pages'}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            void go(props.backHref);
          }}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{props.backLabel ?? 'Pages'}</span>
        </Link>
        <div className={styles.titleBlock}>
          <h1 className={styles.pageName}>
            {titlePanel ? (
              <button
                type="button"
                className={styles.titleBtn}
                aria-label={`${props.pageName}, switch to another page`}
                aria-expanded={panel === titlePanel}
                title="Switch to another page"
                onClick={() => (panel === titlePanel && tab === titlePanel ? setPanel(null) : show(titlePanel))}
              >
                <span>{props.pageName}</span>
                <CaretDown size={14} aria-hidden="true" />
              </button>
            ) : (
              props.pageName
            )}
          </h1>
          <span className={styles.state} data-unpublished={unpublished || undefined}>{stateLabel}</span>
          {schedule && (
            <button type="button" className={styles.schedChip} onClick={openSchedule} aria-haspopup="dialog" title={`Goes live ${when(schedule.at)}`}>
              <Timer size={13} aria-hidden="true" /> Scheduled
            </button>
          )}
        </div>
        <div className={styles.viewSwitch} role="group" aria-label="Preview size">
          <button type="button" className={styles.iconBtn} aria-pressed={view === 'desktop'} onClick={() => setView('desktop')} aria-label="Computer view" title="Computer view">
            <Desktop size={18} />
          </button>
          <button type="button" className={styles.iconBtn} aria-pressed={view === 'phone'} onClick={() => setView('phone')} aria-label="Phone view" title="Phone view">
            <DeviceMobile size={18} />
          </button>
        </div>
        <div className={styles.barTools}>
          <button type="button" className={styles.iconBtn} onClick={() => dispatch({ t: 'undo' })} disabled={!h.past.length} aria-label="Undo" title="Undo (Ctrl+Z)">
            <ArrowUUpLeft size={18} />
          </button>
          <button type="button" className={styles.iconBtn} onClick={() => dispatch({ t: 'redo' })} disabled={!h.future.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
            <ArrowUUpRight size={18} />
          </button>
        </div>
        <span className={styles.status} data-tone={saving === 'error' ? 'error' : status?.tone} role="status" aria-live="polite">{saveLabel}</span>
        <div className={styles.barActions}>
          {!!props.templates?.length && (
            <button type="button" className={styles.ghost} data-wide="" onClick={() => { setTplOpen(true); tplRef.current?.showModal(); }} aria-haspopup="dialog">
              <SquaresFour size={16} aria-hidden="true" /> Templates
            </button>
          )}
          {props.ai && (
            <AskAi
              ai={props.ai}
              doc={doc}
              kind={props.pageKind}
              selected={sel ? { id: sel.id, name: sectionName(sel, defs) } : null}
              onResult={(next, summary) => {
                commit(next);
                setStatus({ tone: 'info', text: `${summary} It is in your draft; Undo takes it back.` });
              }}
            />
          )}
          {props.viewLink !== false && (published || !props.notLive) && (
            <a href={props.pagePath} target="_blank" rel="noreferrer" className={styles.ghost} data-wide="">View page</a>
          )}
          <button type="button" className={styles.primary} onClick={askPublish} disabled={publishing || !unpublished}>
            Publish
          </button>
          <div className={styles.more} ref={moreRef}>
            <button type="button" className={styles.iconBtn} aria-expanded={moreOpen} aria-controls="editor-more" aria-label="More" title="More" onClick={() => setMoreOpen((o) => !o)}>
              <DotsThree size={20} weight="bold" />
            </button>
            {moreOpen && (
              <div id="editor-more" className={styles.moreList} data-more-list="">
                {!!props.templates?.length && (
                  <button type="button" data-narrow="" onClick={pick(() => { setTplOpen(true); tplRef.current?.showModal(); })}>
                    <SquaresFour size={16} aria-hidden="true" /> Templates
                  </button>
                )}
                {props.viewLink !== false && (published || !props.notLive) && (
                  <a href={props.pagePath} target="_blank" rel="noreferrer" data-narrow="" onClick={() => setMoreOpen(false)}>
                    <Eye size={16} aria-hidden="true" /> View page
                  </a>
                )}
                <button type="button" onClick={pick(openSchedule)} aria-haspopup="dialog">
                  <Timer size={16} aria-hidden="true" /> {schedule ? 'Scheduled…' : 'Schedule…'}
                </button>
                <button type="button" onClick={pick(() => { setHistOpen(true); histRef.current?.showModal(); })} aria-haspopup="dialog">
                  <ClockCounterClockwise size={16} aria-hidden="true" /> History
                </button>
                {props.moreItems?.map((m) => (
                  <button key={m.label} type="button" onClick={pick(m.onSelect)} aria-haspopup="dialog">
                    {m.icon} {m.label}
                  </button>
                ))}
                {changedFromLive && (
                  <button type="button" data-danger="" onClick={pick(discard)}>
                    <Trash size={16} aria-hidden="true" /> Discard changes
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Phone: one part at a time. */}
      <nav className={styles.tabs} aria-label="Editor parts">
        {[
          { id: 'page', label: 'Preview', icon: <Browser size={18} aria-hidden="true" /> },
          ...rail.slice(0, 2),
          { id: 'settings', label: 'Edit', icon: <PencilSimple size={18} aria-hidden="true" /> },
          ...rail.slice(2),
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            className={styles.tab}
            aria-pressed={tab === t.id}
            onClick={() => (t.id === 'page' || t.id === 'settings' ? setTab(t.id) : show(t.id))}
          >
            {t.icon}
            <span>{t.label}</span>
            {'dot' in t && t.dot && <i className={styles.dot}><span className="sr-only"> (changed in this draft)</span></i>}
          </button>
        ))}
      </nav>

      {/* ── Rail: which side panel is open ── */}
      <nav className={styles.rail} aria-label="Editor panels">
        {rail.map((r) => (
          <button
            key={r.id}
            type="button"
            className={styles.railBtn}
            aria-pressed={panel === r.id}
            onClick={() => {
              if (panel === r.id) {
                setPanel(null);
                setTab('page');
              } else show(r.id);
            }}
          >
            {r.icon}
            <span>{r.label}</span>
            {r.dot && <i className={styles.dot}><span className="sr-only"> (changed in this draft)</span></i>}
          </button>
        ))}
      </nav>

      {/* ── Side panel ── */}
      <aside className={`${styles.panel} ${styles.left}`} aria-label={rail.find((r) => r.id === panel)?.label ?? 'Panel'}>
        {panel === 'add' && (
          <section className={styles.insert} aria-label="Add a section">
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Add a section</h2>
            </div>
            <div className={styles.where}>
              <p>{where}</p>
              {addSpot && (
                <button type="button" className={styles.inlineLink} onClick={() => setAddSpot(null)}>
                  {selected ? 'After the selected one instead' : 'At the end instead'}
                </button>
              )}
            </div>
            <p className={styles.help}>Click one to add it, or drag it onto the page where you want it.</p>
            {addable.map(({ group, defs: list }) => (
              <div key={group} className={styles.tileGroup}>
                <h3 className={styles.groupTitle}>{group === 'content' ? 'Your words and photos' : 'From your shop'}</h3>
                <ul className={styles.tiles}>
                  {list.map((t) => (
                    <li key={t.key}>
                      <button type="button" className={styles.tile} disabled={t.full} onClick={() => add(t.key)} onPointerDown={(e) => startTile(e, t.key, t.label)}>
                        <span className={styles.tileIcon}>{props.tileIcon?.(t.key) ?? <Plus size={18} aria-hidden="true" />}</span>
                        <span className={styles.tileText}>
                          <strong>{t.label}</strong>
                          <span>{t.full ? 'Already on this page.' : t.description}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}

        {panel === 'sections' && (
          <>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Sections</h2>
            </div>
            {doc.look && props.lookCss && (
              <div className={styles.lookNote} role="note">
                <p>This draft also changes the <strong>site style</strong>: colours, fonts and buttons on every page, when you publish.</p>
                <button type="button" className={styles.secondary} onClick={() => {
                    const { look: _dropped, ...rest } = doc;
                    void _dropped;
                    commit(rest);
                    setStatus({ tone: 'info', text: 'Keeping the current site style. Undo brings the new style back.' });
                  }}>Keep the current style</button>
              </div>
            )}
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
            <button type="button" className={`${styles.secondary} ${styles.addBelow}`} onClick={() => openAdd(null)}>
              <Plus size={14} aria-hidden="true" /> Add a section
            </button>
            <p className={styles.help}>Drag to reorder, here or on the page itself. Hidden sections stay here but visitors do not see them.</p>
          </>
        )}

        {extraPanels.map((p) => (panel === p.id ? <div key={p.id} className={styles.extra}>{p.render(panelCtx)}</div> : null))}

        {panel === 'checks' && props.checks && (
          <section className={styles.extra} aria-label="Checks">
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Checks</h2>
            </div>
            <p className={styles.help}>
              What could stop people finding this page or reading all of it. Fixes matter most; tips help searches and shared links.
            </p>
            {found.length === 0 ? <p className={styles.checksDone}>Nothing to fix on this page.</p> : checkList([...fixes, ...found.filter((c) => c.level === 'tip')])}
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

      {/* ── Settings: only while a section is selected (on a phone, the Edit tab) ── */}
      <aside className={`${styles.panel} ${styles.right}`} aria-label="Section settings">
        {!sel || !selDef ? (
          <div className={styles.none}>
            <p>Tap a section on the page, or in Sections, to change it.</p>
            <p className={styles.help}>You can also tap any text on the page and type.</p>
          </div>
        ) : (
          <>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>{selDef.label}</h2>
              <button type="button" className={styles.iconBtn} onClick={() => { selectFromPanel(null); setTab('page'); }} aria-label="Close settings" title="Close settings">
                <X size={16} />
              </button>
            </div>
            <div className={styles.secTools}>
              <button type="button" className={styles.iconBtn} onClick={() => commit(moveSection(doc, index, index - 1))} disabled={index <= 0} aria-label="Move up" title="Move up"><ArrowUp size={16} /></button>
              <button type="button" className={styles.iconBtn} onClick={() => commit(moveSection(doc, index, index + 1))} disabled={index >= doc.sections.length - 1} aria-label="Move down" title="Move down"><ArrowDown size={16} /></button>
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
              <button type="button" className={styles.iconBtn} onClick={() => patchSel((s) => ({ ...s, hidden: !s.hidden }))} aria-label={sel.hidden ? 'Show' : 'Hide'} title={sel.hidden ? 'Show to visitors' : 'Hide from visitors'} disabled={locked}>
                {sel.hidden ? <EyeSlash size={16} /> : <Eye size={16} />}
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.danger}`}
                aria-label="Delete section"
                title="Delete section"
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
                    // From the photo library: its description comes along when it has one.
                    onPick={f.kind === 'image' ? (url, alt) => {
                      const altKey = altKeyFor(f.key, selDef.fields);
                      patchSel((s) => ({ ...s, content: { ...s.content, [f.key]: url, [focusKey(f.key)]: '', ...(altKey && alt ? { [altKey]: alt } : {}) } }), `${sel.id}:${f.key}`);
                    } : undefined}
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

      {/* ── History ── */}
      <dialog ref={preflightRef} className={styles.dialog} aria-labelledby="preflight-title">
        <div className={styles.dialogHead}>
          <h2 id="preflight-title" className={styles.panelTitle}>Before you publish</h2>
          <button type="button" className={styles.iconBtn} onClick={() => preflightRef.current?.close()} aria-label="Close"><X size={16} /></button>
        </div>
        <p className={styles.help}>
          {fixes.length === 1 ? 'One thing' : `${fixes.length} things`} on this page could leave some visitors out. You can fix {fixes.length === 1 ? 'it' : 'them'} first, or publish now and come back to {fixes.length === 1 ? 'it' : 'them'}.
        </p>
        {checkList(fixes)}
        <div className={styles.dialogActions}>
          <button type="button" className={styles.secondary} onClick={() => { preflightRef.current?.close(); show('checks'); }}>Fix first</button>
          <button type="button" className={styles.primary} onClick={() => { preflightRef.current?.close(); void publish(); }}>Publish anyway</button>
        </div>
      </dialog>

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
