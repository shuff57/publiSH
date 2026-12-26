'use client';

import { MAX_SECTIONS } from '@/lib/builder/validate';
import { teamSave } from '@/lib/admin-drafts';
import { canTurn, toCanvas } from '@/lib/builder/canvas-from';
import { draftSummary } from '@/lib/builder/preview-changes';
import { stepsDid } from '@/lib/builder/did';
import type { FactOption } from '@/lib/builder/facts';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import Tasks from '@/components/admin-ui/Tasks';
import Choices, { ShowAllChoices } from '@/components/admin-ui/Choices';
import { EditorNavigation, GuideStep, PointAtWords } from '@/components/admin-ui/EditorNavigation';
import { useTap } from './useTap';
import { DID_EVENT, GUIDE_ADD, GUIDE_CLOSE, GUIDE_LOOKS, GUIDE_PHOTO, GUIDE_PUBLISH, GUIDE_SECTIONS, LOGO_HREF, PUBLISH_HREF, PUBLISHED_EVENT } from '@/lib/make-it-yours';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowUp,
  ArrowsOutCardinal,
  Browser,
  CheckCircle,
  ClockCounterClockwise,
  Copy,
  Desktop,
  DeviceMobile,
  DotsSixVertical,
  Eye,
  EyeSlash,
  List,
  LockSimple,
  Plus,
  SquaresFour,
  Timer,
  Browsers,
  Trash,
  Wrench,
  X,
} from '@phosphor-icons/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { LAYOUT_OPTIONS, SCALED_TEXT, layoutControls } from '@/lib/builder/layout';
import { allowedOn } from '@/lib/builder/validate';
import {
  duplicateSection,
  newId,
  insertAfter,
  insertBefore,
  moveBefore,
  moveListItem,
  moveSection,
  newSection,
  removeSection,
  sectionName,
  setPath,
  updateSection,
} from '@/lib/builder/ops';
import { focusKey, type FieldValue, type ListItem, type PageCheck, type PageDoc, type Section, type SectionDef, type SectionDefs } from '@/lib/builder/types';
import { KEEP_VERSIONS, type PageVersion } from '@/lib/builder/store';
import type { FromCanvas, ToCanvas } from './Canvas';
import { emptyItem, Field, newPhoto, Segmented, type FieldEnv, type ImageFieldProps } from './Fields';
import TemplateGallery, { type GalleryTemplate } from './TemplateGallery';
import { OPEN_TIME } from '@/lib/open-time';
import { noLogo, spent, withLogo } from '@/lib/builder/logo';
import { apiStore, EditConflictError, LogoChangedError, type EditorStore } from './editor-store';
import AskAi, { type AiSetup } from './AskAi';
import WhenFields, { MoreOptions } from './WhenFields';
import AnchorField from './AnchorField';
import { PHONE_HINT_KEY, PHONE_QUERY, SMALL_QUERY, badgeText, canvasWidth, fixesLabel, hasAdvancedSet, needsAddress, rememberView, rememberedView, type CanvasSize } from './editor-shell';
import { DesignerBar, DesignerRail, EditorToast, type MoreItem, type RailItem } from './DesignerBar';
import SectionPicker from './SectionPicker';
import SectionList from './SectionList';
import PublishDialog from './PublishDialog';
import panelCss from './DesignerPanels.module.css';
import { PositionPanel } from './PositionPanel';
import type { ArrangeCommand, BlockReport } from './Arrange';
import { applyAdjust, changeLayout, isAdjusted, settleEdit, type Device } from '@/lib/builder/adjust';
import { isShowing, showLabel, showPhase } from '@/lib/builder/when';
import { useSiteMinute } from './useSiteMinute';
import { fixButtonLabel, liveUrl, publishedMessage, shownAddress } from './publish-message';
import { splitTiles } from './add-order';
import { pageSectionChoices } from './link-target';
import { changedPhoto, requestPhotoOpen } from '@/components/admin-ui/photo-request';
import { useShared, type SharedSetup } from './useShared';
import { ShareForm, SharedNote } from './SharedNote';
import { canShare, refsIn, restoreShared, stripShared, unlinkSection } from '@/lib/builder/shared';
import styles from './Editor.module.css';
import { usePageRecovery } from './PageRecovery';
import EditorMode, { type Mode as EditorView } from './EditorMode';
import FormScroll from '@/components/admin-ui/FormScroll';
import SimpleEditor, { SaveProgress } from './SimpleEditor';
import { isCopyKey } from './copy-key';
import type { CanvasMode } from './Canvas';

function ContentFields({ def, children }: { def: SectionDef; children: React.ReactNode[] }) {
  const labels = def.fields.map(field => field.label);
  if (def.type === 'menuHero') {
    const between = def.fields.map(f => f.key === 'betweenTitle' || f.key === 'betweenText');
    return <>
      {children.filter((_, i) => !between[i])}
      <details className={styles.moreOptions}>
        <summary>When there’s no current menu</summary>
        <div className={styles.sceneFields}>{children.filter((_, i) => between[i])}</div>
      </details>
    </>;
  }
  if (def.type !== 'scene') {
    return <Choices noun="fields" pageSize={labels.length === 3 ? 3 : 2} labels={labels.length > 8 ? labels : undefined}
      upcoming={labels.length <= 8 ? labels : undefined}>{children}</Choices>;
  }

  // Keep every control mounted so opening another group preserves in-progress input.
  const groups = ['Text and placement', 'Picture', 'Links on the picture'];
  const groupFor = def.fields.map(({ key }) =>
    ['title', 'heading'].includes(key) ? 0 : ['spots', 'labels'].includes(key) ? 2 : 1);
  return groups.map((label, index) => (
    <details key={label} name="scene-content" className={styles.moreOptions} open={index === 0}>
      <summary>{label}</summary>
      <div className={styles.sceneFields}>{children.filter((_, i) => groupFor[i] === index)}</div>
    </details>
  ));
}

export interface EditorProps {
  /** Shared sections (lib/builder/shared.ts): offered in Add, edited on the page, published on their own. */
  shared?: SharedSetup;
  /** Site facts the words can hold ({phone}; lib/builder/facts.ts), offered beside each text box. */
  facts?: FactOption[];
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
    editRevision?: string | null;
    versions: PageVersion[];
    /** A copy set to go live at scheduledAt (ISO). */
    scheduled?: PageDoc | null;
    scheduledAt?: string | null;
  };
  ImageField: React.ComponentType<ImageFieldProps>;
  linkSuggestions: { href: string; label: string }[];
  /** A line under the Publish button, e.g. how soon the change reaches visitors. */
  publishNote?: string;
  offline?: boolean;
  offlineMessage?: string;
  siteName?: string;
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
  /** Publish did not go through. `logoChanged`: because another logo is on the site since, and the owner is told so. */
  onPublishFailed?: (logoChanged: boolean) => void;
  /** Something the owner should hear as the editor opens. */
  openingNote?: string;
  /** A draft's site look (PageDoc.look) as CSS for the preview. Without it, looks are not shown or kept. */
  lookCss?: (look: Record<string, unknown>) => string;
  describeLook?: (look: Record<string, unknown>) => string;
  /** The logo visitors see now (null: none), for the preview. A draft's own (PageDoc.logo) is shown instead of it. */
  siteLogo?: PageDoc['logo'];
  currentLook?: string;
  /** Ready-made designs this page can switch to (Templates in the top bar). Each loads into the draft. */
  templates?: GalleryTemplate[];
  /** The kinds of business the gallery groups templates into. */
  templateCategories?: { key: string; label: string }[];
  /** Where the page is kept. Missing: the admin API at `api` (publiSH's sandbox keeps it in the tab). */
  store?: EditorStore;
  /** The back link's words (default "Pages"). */
  backLabel?: string;
  /** Where the page editor's own Exit goes (default: backHref). The other ways of editing go back to the list of pages. */
  exitHref?: string;
  /** The site itself is not open to everyone yet (a preview): Publish says so. */
  notPublic?: boolean;
  /** Its owner has already asked for it to be opened (lib/open-site.ts). */
  openAsked?: boolean;
  /** Home is not on the site yet, so there is nothing to open: the request waits for that. */
  openEarly?: boolean;
  /** The site's public address ("https://example.com"): the confirmation after Publish shows it with the page path. */
  siteOrigin?: string;
  /** Show "View page" (default true; publiSH's sandbox has no live page to open). */
  viewLink?: boolean;
  /** Ask AI (components/builder/AskAi.tsx). Missing: no Ask AI button. */
  ai?: AiSetup;
  /** The site's own side panels (its pages, style, menus...), after Add and Sections in the rail. */
  panels?: EditorPanel[];
  simpleStyle?: (ctx: PanelContext) => React.ReactNode;
  /** Guided's own logo panel (?panel=logo). */
  simpleLogo?: (ctx: PanelContext) => React.ReactNode;
  /** Publish starts with a picked look included (the client is following "Make it yours"). */
  styleByDefault?: boolean;
  /** The panel open when the editor starts (default "sections"); also from ?panel= on the address. */
  initialPanel?: string;
  /** Extra entries for the More menu, e.g. a page's own settings. */
  moreItems?: { label: string; icon?: React.ReactNode; onSelect: () => void }[];
  /** Pixels above the editor kept for the host's own strip (publiSH's sandbox banner). Default 0: full screen. */
  top?: number;
  /**
   * What to check on the page (the site knows its sections): shown in a Checks panel, and the "fix"
   * ones again before Publish, which then asks whether to publish anyway. Missing: no Checks panel.
   */
  checks?: (doc: PageDoc) => PageCheck[];
  checkAction?: (check: PageCheck, ctx: PanelContext) => React.ReactNode;
  checksAction?: (checks: PageCheck[], ctx: PanelContext, renderFindings: (suggestionFor: (id: string) => React.ReactNode) => React.ReactNode) => React.ReactNode;
  /** Filled with the panel context after each render, for the host's own dialogs (e.g. page settings). */
  contextRef?: React.RefObject<PanelContext | null>;
  /** The site's clock (an IANA zone), for sections shown between dates (lib/builder/when.ts). Default UTC. */
  timeZone?: string;
  /**
   * Shows this page on the preview instead of the draft (e.g. a second version of a section being tried). Only the
   * preview changes: the draft, its saving and its undo stay the draft's own.
   */
  previewDoc?: (draft: PageDoc) => PageDoc | null;
  /** Words typed on the preview while previewDoc shows a page (see PreviewTake). */
  onPreviewEdit?: (id: string, path: string, value: string) => PreviewTake;
  /** A list item dragged (or moved with its buttons) on the preview while previewDoc shows a page (see PreviewTake). */
  onPreviewMoveItem?: (id: string, key: string, from: number, to: number) => PreviewTake;
  /** One more item added to a list on that preview. */
  onPreviewAddItem?: (id: string, key: string, item: ListItem) => PreviewTake;
  /**
   * Why this section's fields can't be changed here right now, or null. E.g. the preview shows another version of it,
   * so changes to the draft's copy would neither show nor be what the owner thinks they are editing.
   */
  sectionLock?: (sec: Section) => string | null;
  /** Something of the site's own under the selected section's tools (e.g. "Try another version"). */
  sectionExtra?: (sec: Section) => React.ReactNode;
  /**
   * After every change to the draft, however it came (typing, Undo, Redo, Ask AI, a template, History...), and once
   * when the editor opens. Called after the change is drawn, never while drawing.
   */
  onDraftChange?: (draft: PageDoc) => void;
}

/**
 * What the site did with a change made on the preview while previewDoc shows a page: 'kept' it (in the part shown
 * instead of the draft), 'refused' it (the preview is put back as it was), or false: the draft takes it as usual.
 */
export type PreviewTake = 'kept' | 'refused' | false;

/** What a site's own panel gets from the editor. */
export interface PanelContext {
  doc: PageDoc;
  /** Changes the draft (one undo step; the same key within a second is one step). */
  commit: (doc: PageDoc, key?: string) => void;
  /** A logo waiting in the draft gives way to a newer one on the site, for good. */
  forgetLogo: () => void;
  /** The logo waiting in the draft is wanted over this one on the site (its logoKey). */
  logoOver: (key: string) => void;
  /** Saves the draft now. False when it could not be saved (the editor says why). */
  flush: () => Promise<boolean>;
  /** Saves the draft, then goes to another address in the admin. */
  go: (href: string) => void;
  /** Loads the preview again, e.g. after the menus changed. Settles once the page is there. */
  reloadPreview: () => Promise<void>;
  say: (tone: 'info' | 'ok' | 'error', text: string) => void;
  /** Opens a side panel (on a phone: its tab). */
  show: (id: string) => void;
  /** Selects a section and opens its fields. */
  openSection: (id: string) => void;
  /** What the editor's own fields use (photo picker, link suggestions), for a panel that edits a section's content. */
  fieldEnv: FieldEnv;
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

// Only the move that created this entry may be undone from a section's toolbar.
type HistoryEntry = { doc: PageDoc; movedId?: string };
interface History {
  past: HistoryEntry[];
  doc: PageDoc;
  future: HistoryEntry[];
  /** Typing into one field within a second counts as one step. */
  lastKey: string | null;
  lastAt: number;
  /** Drops block offsets an edit made stale (lib/builder/adjust.ts). */
  settle: (before: PageDoc, after: PageDoc) => PageDoc;
  /** The preview's last block change taken in, sent back with the page. */
  seen?: number;
}

type Act =
  | { t: 'set'; doc: PageDoc; key?: string; movedId?: string }
  | { t: 'apply'; fn: (d: PageDoc) => PageDoc; key?: string; movedId?: string; seq?: number }
  | { t: 'undo'; movedId?: string }
  | { t: 'redo' }
  | { t: 'reset'; doc: PageDoc }
  /** The waiting logo went out with `sent`, or (without it) gave way to one changed elsewhere: no Undo brings it back. */
  | { t: 'logoDone'; sent?: PageDoc }
  /** The owner knows which logo is on the site now (`over`): the waiting one is chosen over that. */
  | { t: 'logoOver'; over: string };

function history(h: History, a: Act): History {
  switch (a.t) {
    case 'apply': {
      const doc = a.fn(h.doc);
      return doc === h.doc ? h : history(h, { t: 'set', doc, key: a.key, movedId: a.movedId });
    }
    case 'set': {
      const now = Date.now();
      const doc = h.settle(h.doc, a.doc);
      if (a.key && a.key === h.lastKey && now - h.lastAt < 1000) return { ...h, doc, lastAt: now };
      return { ...h, past: [...h.past, { doc: h.doc, movedId: a.movedId }].slice(-100), doc, future: [], lastKey: a.key ?? null, lastAt: now };
    }
    case 'undo': {
      const last = h.past.at(-1);
      if (!last || (a.movedId !== undefined && a.movedId !== last.movedId)) return h;
      return { ...h, past: h.past.slice(0, -1), doc: last.doc, future: [{ doc: h.doc, movedId: last.movedId }, ...h.future], lastKey: null, lastAt: 0 };
    }
    case 'redo': {
      const next = h.future[0];
      if (!next) return h;
      return { ...h, past: [...h.past, { doc: h.doc, movedId: next.movedId }], doc: next.doc, future: h.future.slice(1), lastKey: null, lastAt: 0 };
    }
    case 'reset':
      return { ...h, past: [], doc: a.doc, future: [], lastKey: null, lastAt: 0 };
    case 'logoOver':
      return h.doc.logo === undefined ? h : { ...h, doc: { ...h.doc, logoFrom: a.over } };
    case 'logoDone': {
      const doc = a.sent ? spent(h.doc, { ...a.sent, look: undefined }) : noLogo(h.doc);
      // A step that only changed the logo is nothing to undo any more.
      const steps = (list: HistoryEntry[]) => {
        let next = doc;
        return list.flatMap((e) => {
          const was = noLogo(e.doc), alike = was.sections === next.sections && was.look === next.look && was.policy === next.policy && next.logo === undefined;
          next = was;
          return alike ? [] : [{ ...e, doc: was }];
        });
      };
      return { ...h, past: steps([...h.past].reverse()).reverse(), doc, future: steps(h.future), lastKey: null, lastAt: 0 };
    }
  }
}

/** history(), also noting which of the preview's block changes the page now holds (even one that changed nothing). */
function reduce(h: History, a: Act): History {
  const next = history(h, a);
  return a.t === 'apply' && a.seq !== undefined ? { ...next, seen: a.seq } : next;
}

/** The same page, as it is stored: a shared section's words are its own, not the page's (lib/builder/shared.ts). */
const same = (a: PageDoc | null, b: PageDoc | null) =>
  JSON.stringify([a ? stripShared(a).sections : null, a?.look ?? null, a?.logo === undefined ? 0 : [a.logo, a.logoFrom]]) === JSON.stringify([b ? stripShared(b).sections : null, b?.look ?? null, b?.logo === undefined ? 0 : [b.logo, b.logoFrom]]);
const when = (sqlTime: string) =>
  new Date(sqlTime.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(sqlTime) ? '' : 'Z')).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

type Status = { tone: 'info' | 'ok' | 'error'; text: string } | null;

/**
 * The strip under the top bar after Publish: what went live and where, the page to open and what is left to fix. Its own
 * state, so "Saving…" in the top bar never replaces it and the toolbar never reflows around it.
 */
type Published = { tone: 'info' | 'ok'; text: string; href: string | null } | null;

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

/** The Sections list's tag for a section shown between dates: a word, with the dates on hover. */
function rowWhen(s: Section, now: string): { tag: string; label: string } | null {
  const label = showLabel(s.show, now);
  if (!label) return null;
  const phase = showPhase(s.show, now);
  const tag = phase === 'ended' ? 'Ended' : phase === 'now' ? 'Showing' : s.show?.yearly ? 'Yearly' : 'Not yet';
  return { tag, label };
}

/** Has the owner already been told, on this browser, how to open a section's fields on a phone? */
function phoneHintSeen(): boolean {
  try {
    return window.localStorage.getItem(PHONE_HINT_KEY) === '1';
  } catch {
    return false;
  }
}
function rememberPhoneHint() {
  try {
    window.localStorage.setItem(PHONE_HINT_KEY, '1');
  } catch {
    // Private window or blocked storage: the hint may show again next time.
  }
}

// ── Section list row ─────────────────────────────────────────────────────────────────────────

function Row({
  s,
  name,
  when,
  selected,
  locked,
  onSelect,
  onToggle,
}: {
  s: Section;
  name: string;
  when: { tag: string; label: string } | null;
  selected: boolean;
  locked: boolean;
  onSelect: () => void;
  onToggle: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: s.id });
  return (
    <li
      ref={setNodeRef}
      className={styles.row}
      data-selected={selected || undefined}
      data-hidden={s.hidden || undefined}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button type="button" className={styles.grip} {...attributes} {...listeners} aria-label={`Drag to move ${name}. Use space, then the arrow keys.`}>
        <DotsSixVertical size={18} weight="bold" />
      </button>
      <button type="button" className={styles.rowName} onClick={onSelect} aria-current={selected || undefined}>
        <span>{name}</span>
        {s.hidden ? (
          <small>Hidden</small>
        ) : when ? (
          <small title={when.label}>{when.tag}</small>
        ) : s.shared ? (
          <small title="A shared section: the same on every page that uses it">Shared</small>
        ) : null}
      </button>
      {locked ? (
        <span className={styles.lock} title="This page's own part: it can be moved, not hidden or deleted.">
          <LockSimple size={15} aria-label="Fixed part" />
        </span>
      ) : (
        <button
          type="button"
          className={styles.iconBtn}
          onClick={onToggle}
          aria-label={s.hidden ? `Show ${name}` : `Hide ${name}`}
          title={s.hidden ? 'Hidden from visitors. Click to show.' : 'Hide from visitors'}
        >
          {s.hidden ? <EyeSlash size={16} /> : <Eye size={16} />}
        </button>
      )}
    </li>
  );
}

// ── The editor ───────────────────────────────────────────────────────────────────────────────

/** Once the new photo has arrived (or after a few seconds): said while the old one still shows, "Photo changed." reads as "it did not work". */
export function afterPhoto(src: string, say: () => void) {
  let said = false;
  const once = () => { if (!said) { said = true; say(); } };
  const img = new Image();
  img.onload = img.onerror = once;
  setTimeout(once, 4000);
  img.src = src;
}

/** The simple and advanced editors share one draft, preview and history. */
export default function Editor(props: EditorProps) {
  const { defs, initial, api } = props;
  const router = useRouter();
  const guideNavigation = useContext(EditorNavigation);
  const pointAtWords = useContext(PointAtWords);
  /** The first steps are open above the editor: it shows only what they need (TourBar.module.css hides the rest of the bar). */
  const guideStep = useContext(GuideStep);
  const say = useTap();
  const allowedMenuLeave = useRef(false);
  // Keep the revision from this editor's original load, even if the surrounding route refreshes.
  const [store] = useState(() => props.store ?? apiStore(api, initial.editRevision ?? null));
  const start = initial.draft ?? initial.published ?? initial.builtIn;
  const [h, dispatch] = useReducer(reduce, { past: [], doc: start, future: [], lastKey: null, lastAt: 0, settle: (a: PageDoc, b: PageDoc) => settleEdit(a, b, defs) });
  const doc = h.doc;
  const shared = useShared(props.shared, doc);
  /** "Share this section" open for the selected section. */
  const [sharing, setSharing] = useState(false);
  const [sharedBusy, setSharedBusy] = useState(false);
  const [published, setPublished] = useState<PageDoc | null>(initial.published);
  const [versions, setVersions] = useState(initial.versions);
  const publishNote = props.offline ? undefined : props.publishNote;
  const [selected, setSelected] = useState<string | null>(null);
  /** Where Add puts a section when it was opened from a + on the page. */
  const [browse, setBrowse] = useState(false);
  const [sectionQuery, setSectionQuery] = useState('');
  const [addGroup, setAddGroup] = useState('');
  const [showLibrary, setShowLibrary] = useState(false);
  const [addSpot, setAddSpot] = useState<{ before: string | null } | null>(null);
  const extraPanels = props.panels ?? [];
  const panelIds = ['add', 'sections', 'page', ...extraPanels.map((p) => p.id), ...(props.checks ? ['checks'] : [])];
  const firstPanel = props.initialPanel && panelIds.includes(props.initialPanel) ? props.initialPanel : 'sections';
  /** The panel a link asks for (?panel=), when the page editor has it. */
  function ownPanel(id: string | null | undefined): string | null {
    if (!id) return null;
    if (id === 'looks') return props.simpleStyle ? 'looks' : panelIds.includes('style') ? 'style' : null;
    if (id === 'logo') return props.simpleLogo ? 'logo' : null;
    return panelIds.includes(id) && id !== 'page' ? id : null;
  }

  const [mode, setMode] = useState<CanvasMode>('full');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const modeBeforeLook = useRef<CanvasMode | null>(null);
  const [viewResult, setViewResult] = useState(false);
  const [keptStyle, setKeptStyle] = useState(false);
  const [receiptChanges, setReceiptChanges] = useState('');
  const [styleByDefault, setStyleByDefault] = useState(!!props.styleByDefault);
  const [includeStyle, setIncludeStyle] = useState(styleByDefault);
  const [logoOpen, setLogoOpen] = useState(false);
  const [returnToAdvanced, setReturnToAdvanced] = useState(false);
  const [styling, setStyling] = useState(false);
  /**
   * The page editor every owner starts in: the page itself, its panels and Publish (DesignerBar.tsx). The other ways of
   * editing (Guided, Full canvas, Advanced) share its draft, canvas and handlers, and are under More.
   */
  const [designer, setDesigner] = useState(true);
  /** Its settings panel, for the selected section. One panel is open at a time: this one or the rail's. */
  const [settingsOpen, setSettingsOpen] = useState(false);
  // A photo tapped on the page opens only its picker: the section's settings are drawn for it, unseen, and the page stays put.
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  /** Looking at the page as a visitor would. */
  const [previewing, setPreviewing] = useState(false);
  const beforePreview = useRef<{ view: CanvasSize; top: number } | null>(null);
  const [asking, setAsking] = useState(props.initialPanel === 'publish');
  /** What just happened; `step`: how many changes there were then, while Undo still means this one. */
  const [toast, setToast] = useState<{ text: string; step?: number; next?: { label: string; run: () => void } } | null>(props.openingNote ? { text: props.openingNote } : null);
  /** Designer's "Move & resize", and what the preview says is selected while it is on. */
  const [arrange, setArrange] = useState(false);
  const [arranged, setArranged] = useState<{ block: BlockReport | null; device: Device | null }>({ block: null, device: null });
  /** The section whose moved blocks a layout choice just put back, so the panel can say so. */
  const [layoutReset, setLayoutReset] = useState<string | null>(null);
  /** The page editor's open panel (null: closed). "looks" and "logo" are the host's short ones (simpleStyle, simpleLogo). */
  const [railPanel, setRailPanel] = useState<string | null>(() => ownPanel(props.initialPanel));

  /** The part shown on a phone: the page, the selected section's settings, or a panel. */
  const [tab, setTab] = useState<string>(firstPanel);
  const [openedMenus, setOpenedMenus] = useState(firstPanel === 'menus');
  const settingsRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const hasMenuChanges = useCallback(() => !!menuRef.current?.querySelector('[data-menu-changes], [data-editing-link]'), []);
  const [view, setView] = useState<CanvasSize>('fit');
  /** On a phone, tapping the page only draws a selection box: the first time, a note says to tap Edit (see the stage). */
  const [phoneHint, setPhoneHint] = useState(false);
  const [status, setStatus] = useState<Status>(initial.draft && !same(initial.draft, initial.builtIn) ? { tone: 'info', text: 'Draft restored' } : null);
  const [done, setDone] = useState<Published>(null);
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saving' | 'error'>('idle');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  // Dates are shown in the viewer's own time zone, so the History list is only drawn in the browser.
  const [histOpen, setHistOpen] = useState(false);
  const [schedule, setSchedule] = useState<{ doc: PageDoc; at: string } | null>(
    initial.scheduled && initial.scheduledAt ? { doc: initial.scheduled, at: initial.scheduledAt } : null
  );
  const [schedAt, setSchedAt] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [schedError, setSchedError] = useState('');
  const histRef = useRef<HTMLDialogElement>(null);
  const tplRef = useRef<HTMLDialogElement>(null);
  const toolButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const returnTool = useRef<string | null>(null);
  // The gallery is drawn only while open, so its Preview frame never loads in the background.
  const [tplOpen, setTplOpen] = useState(false);
  useEffect(() => {
    const d = tplRef.current;
    if (!d) return;
    const onClose = () => setTplOpen(false);
    d.addEventListener('close', onClose);
    return () => d.removeEventListener('close', onClose);
  }, [mode]);
  const schedRef = useRef<HTMLDialogElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const mountCanvas = useCallback((frame: HTMLIFrameElement | null) => {
    frameRef.current = frame;
    setCanvasReady(false);
  }, []);
  const stageRef = useRef<HTMLDivElement>(null);
  const ready = useRef(false);
  const savedRef = useRef<PageDoc>(start);

  const live = published ?? (props.notLive ? null : initial.builtIn);
  const unpublished = !live || !same(doc, live);
  // Asked for in this visit, or before it.
  const [askedNow, setAskedNow] = useState(false);
  const openAsked = props.openAsked || askedNow;
  /** A site still being made, whose page was never published: it can go out as it is, or its owner could never ask to open. */
  const publishable = unpublished || (!published && !!props.notPublic);
  /** Shared sections on this page with changes visitors don't see yet (they have their own Publish). */
  const sharedWaiting = refsIn(doc).filter((id) => shared.waiting(id));
  const draftNotScheduled = !!schedule && !same(doc, schedule.doc);
  const sel = doc.sections.find((s) => s.id === selected) ?? null;
  /** The minute it is on the site's clock, for sections shown between dates. */
  const now = useSiteMinute(props.timeZone);
  const selDef = sel ? defs[sel.type] : null;
  // Its seldom-used fields that already hold something: settled when it is chosen, so a field does not move away while somebody types in it.
  const rareHeld = useMemo(() => new Set((selDef?.fields ?? []).filter((f) => f.rare && sel?.content[f.key]).map((f) => f.key)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per chosen section
    [sel?.id]);
  /** The site says this section's fields can't change here right now (sectionLock). */
  const selLock = sel ? props.sectionLock?.(sel) ?? null : null;
  const active = tab === 'settings' && !sel ? 'sections' : tab;
  const designerView = designer && mode === 'full';
  /** The side panel drawn on the left: the tab in Advanced, the rail's choice in Designer. */
  const leftPanel = designerView ? railPanel : active;

  const commit = useCallback((next: PageDoc, key?: string) => dispatch({ t: 'set', doc: next, key }), []);
  /** Says what a change did, with Undo, once the change is in: `commit(...)` right after. `photo`: once that photo has arrived. */
  const saying = useRef<{ text: string; next?: { label: string; run: () => void }; photo?: string } | null>(null);
  const announce = (text: string, next?: { label: string; run: () => void }, photo?: string) => { saying.current = { text, next, photo }; };
  const lastDoc = useRef(doc);
  useEffect(() => {
    lastDoc.current = doc;
    const { photo, ...said } = saying.current ?? { text: '' };
    const step = h.past.length;
    // Changed again while the photo was on its way: the message, and its Undo, would be about something else.
    if (said.text && photo) { setToast(null); afterPhoto(photo, () => { if (lastDoc.current === doc) setToast({ ...said, step }); }); }
    else if (said.text) setToast({ ...said, step });
    // Something else changed since: its Undo would no longer be this one's.
    else setToast((t) => (t?.step === undefined ? t : null));
    saying.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per change of the page
  }, [doc]);
  // The new editor's bar only says saved or not. Anything else worth telling (a menu saved, a version loaded, why a drag
  // did not work) shows as the same short message a change gets. Publishing answers in its own dialog.
  useEffect(() => {
    if (designerView && status && saving !== 'error' && !/^(Draft (saved|restored)|Saving|Publish)/.test(status.text)) setToast({ text: status.text });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per message
  }, [status]);
  /** Small windows (a phone): a panel covers the page, so doing something in it closes it. */
  const small = () => window.matchMedia(SMALL_QUERY).matches;

  /** Opens a side panel (on a phone: its tab). */
  const show = useCallback((id: string) => {
    if (id === 'menus') setOpenedMenus(true);
    setMode('full');
    setTab(id);
    setPreviewing(false);
    setSettingsOpen(id === 'settings');
    // The colors, the logo and the menu are about the whole site: no part stays picked, with its frame and buttons.
    if (designer && !['settings', 'page', 'add', 'sections', 'checks'].includes(id)) setSelected(null);
    setRailPanel(id === 'settings' || id === 'page' ? null : id);
  }, [designer]);

  // ── Preview iframe ──
  /** What the preview shows: the draft, or the page the site asked for instead (previewDoc). */
  const { previewDoc } = props;
  const shownInstead = useMemo(() => previewDoc?.(doc) ?? null, [previewDoc, doc]);
  const canvasDoc = shownInstead ?? doc;
  const previewingRef = useRef(false);
  previewingRef.current = !!shownInstead;
  const onPreviewEditRef = useRef(props.onPreviewEdit);
  onPreviewEditRef.current = props.onPreviewEdit;
  const onPreviewMoveItemRef = useRef(props.onPreviewMoveItem);
  onPreviewMoveItemRef.current = props.onPreviewMoveItem;
  const onPreviewAddItemRef = useRef(props.onPreviewAddItem);
  onPreviewAddItemRef.current = props.onPreviewAddItem;
  /** The draft (what is saved); the preview's own page is canvasRef. */
  const docRef = useRef(doc);
  const canvasRef = useRef(canvasDoc);
  const selRef = useRef(selected);
  const [finishedTyping, setFinishedTyping] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  /** A picture link is being resized on a phone (SceneEdit): the bar of editor parts is put away until it is done. */
  const [resizing, setResizing] = useState(false);
  const [comparingText, setComparingText] = useState(false);
  const [dropHint, setDropHint] = useState('');
  const insertion = useMemo(() => {
    if (mode !== 'full' || leftPanel !== 'add') return null;
    // The click path inserts after the selection unless the owner picked a +.
    // Show the same gap in terms of the next visible section, just as a drag does.
    const selectedIndex = doc.sections.findIndex(s => s.id === selected);
    const defaultAt = selectedIndex < 0 ? doc.sections.length : selectedIndex + 1;
    const requested = addSpot && doc.sections.findIndex(s => s.id === addSpot.before);
    const at = requested === null ? defaultAt : requested < 0 ? doc.sections.length : requested;
    function destination(position: number) {
      const next = doc.sections.slice(position).find(s => !s.hidden);
      return {
        index: doc.sections.slice(0, position).filter(s => !s.hidden).length,
        label: designerView ? 'It goes here' : next ? `Add before “${sectionName(next, defs)}”` : 'Add at the end',
      };
    }
    const target = destination(at);
    const alternative = destination(defaultAt);
    // The page editor opens its own list of sections instead.
    const quick = addSpot && !showLibrary && !designerView ? Object.values(defs)
      .filter(d => d.group === 'content' && !d.required && allowedOn(d, props.pageKind)
        && (!d.maxPerPage || doc.sections.filter(s => s.type === d.type).length < d.maxPerPage))
      .sort((a, b) => Number(b.type === 'text') - Number(a.type === 'text'))
      .slice(0, 3).map(d => ({ key: d.type, label: d.type === 'hero' ? 'Big opening' : d.label })) : [];
    return { ...target, quick, alternative: target.index !== alternative.index ? alternative.label : null };
  }, [mode, leftPanel, doc.sections, addSpot, showLibrary, selected, defs, props.pageKind, designerView]);
  const insertionRef = useRef(insertion);
  const choosingAtMarker = !!insertion?.quick.length;
  useEffect(() => {
    if (!choosingAtMarker) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setAddSpot(null);
      setTab('sections');
      setRailPanel('sections');
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [choosingAtMarker]);
  // Keep the editable nodes mounted when a click opens settings or a tile is dragged over the page.
  // Designer keeps the page in direct editing (section tag, arrows, +) whichever side panel is open.
  const canvasMode = designerView ? (previewing ? 'preview' : comparingText ? 'guided' : 'full') : (mode === 'simple' && !styling) || (mode === 'full' && tab === 'settings' && comparingText) ? 'guided'
    : mode === 'full' && !['sections','page','settings','add'].includes(tab) ? 'simple' : mode;
  // Preview and the simple view redraw the page without the boxes that report the end of typing, so end it here.
  useEffect(() => { if (canvasMode === 'preview' || canvasMode === 'simple') setTyping(false); }, [canvasMode]);
  // Not while the preview shows another version of a section (previewDoc): its blocks are not the draft's.
  const arranging = designerView && arrange && canvasMode === 'full' && !shownInstead;
  const arrangingRef = useRef(arranging);
  arrangingRef.current = arranging;
  const canPreview = saving !== 'error' && shared.saving !== 'error';
  const openPreview = useCallback(() => {
    if (!canPreview || holdSaves.current) return;
    setMovingId(null);
    setTyping(false);
    setIncludeStyle(styleByDefault);
    setKeptStyle(false);
    setReturnToAdvanced(true);
    setMode('preview');
  }, [canPreview, styleByDefault]);
  const send = useCallback((m: ToCanvas) => frameRef.current?.contentWindow?.postMessage(m, window.location.origin), []);

  useEffect(() => {
    /** True when the site took a change made on the preview (previewDoc); a refused one puts the preview back, since
     *  the preview has already made it on its own copy. */
    const takenOnPreview = (r: PreviewTake | undefined) => {
      if (r === 'refused') send({ type: 'doc', doc: canvasRef.current });
      return !!r;
    };
    function onMessage(e: MessageEvent<FromCanvas>) {
      if (e.origin !== window.location.origin || e.source !== frameRef.current?.contentWindow) return;
      const m = e.data;
      if (m?.type === 'ready') {
        ready.current = true;
        setCanvasReady(true);
        setResizing(false);
        send({ type: 'insertion', gap: insertionRef.current });
        send({ type: 'mode', mode: canvasMode });
        send({ type: 'doc', doc: canvasRef.current });
        send({ type: 'css', css: lookCssRef.current(docRef.current) });
        if (shownLogoRef.current !== undefined) send({ type: 'logo', logo: shownLogoRef.current });
        send({ type: 'select', id: selRef.current });
        send({ type: 'zoom', scale: zoomRef.current });
        send({ type: 'arrange', on: arrangingRef.current });
        send({ type: 'easy', ...easyRef.current });
        send({ type: 'around', ...aroundRef.current });
        send({ type: 'textSizes', sizes: sizesRef.current });
      } else if (m?.type === 'resizing') {
        // Also while previewing: that is when the picture's buttons go, and they say so.
        setResizing(m.active);
      } else if (canvasMode === 'preview' || (canvasMode === 'simple' && m?.type !== 'select')) {
        return;
      } else if (m?.type === 'finishedTyping' && canvasMode === 'full') {
        setFinishedTyping(m.id);
      } else if (m?.type === 'preview' && canvasMode === 'full') {
        openPreview();
      } else if (m?.type === 'insertionMenu' && insertionRef.current) {
        if (m.action === 'more') setShowLibrary(true);
        else {
          setAddSpot(null);
          setTab('sections');
          setRailPanel('sections');
        }
      } else if (m?.type === 'moving') {
        if (m.id) setFinishedTyping(null);
        setMovingId(m.id);
      } else if (m?.type === 'typing') {
        if (m.active) setFinishedTyping(null);
        setTyping(m.active);
      } else if (m?.type === 'dropHint') {
        setDropHint(m.text);
      } else if (m?.type === 'select') {
        // In Guided the picked part takes the place of the logo's panel.
        setStyling(false);
        setLogoOpen(false);
        setFinishedTyping(previous => previous === m.id ? previous : null);
        setSelected(m.id);
        if (mode === 'full' && m.id) {
          // Direct editing keeps its mode. A wide screen can show the selected fields beside it.
          setTab(old => old === 'page' ? old : 'settings');
        }
        // A phone shows one part at a time and typing on the page needs it in view, so the first tap does not switch
        // parts: it says where the fields are. Computers (the settings are already beside the page) never see this.
        if (m.id && !designerView && window.matchMedia(PHONE_QUERY).matches && !phoneHintSeen()) {
          rememberPhoneHint();
          setPhoneHint(true);
        }
      } else if (m?.type === 'edit' && previewingRef.current && takenOnPreview(onPreviewEditRef.current?.(m.id, m.path, m.value))) {
        // Typed into the part of the preview shown instead of the draft (previewDoc): the site kept or refused it.
      } else if (m?.type === 'textSize') {
        pickSizeRef.current(m.id, m.size);
      } else if (m?.type === 'edit') {
        // Applied to the newest doc: several keystrokes can arrive before React re-renders.
        dispatch({
          t: 'apply',
          fn: (d) => updateSection(d, m.id, (s) => ({ ...s, content: setPath(s.content, m.path, m.value) })),
          key: m.undoGroup ?? (m.separateUndo ? undefined : `${m.id}:${m.path}`),
        });
      } else if (m?.type === 'move') {
        // Dragged on the page (or moved with its up/down buttons). Each move is its own undo step.
        dispatch({ t: 'apply', fn: (d) => moveBefore(d, m.id, m.before), movedId: m.id });
        setSelected(m.id);
      } else if (m?.type === 'undoTyping' && canvasMode === 'full' && m.id === selRef.current) {
        setFinishedTyping(null);
        dispatch({ t: 'undo' });
      } else if (m?.type === 'undoMove' && typeof m.id === 'string') {
        dispatch({ t: 'undo', movedId: m.id });
      } else if (m?.type === 'adjust' && arrangingRef.current) {
        const change = m.change;
        dispatch({ t: 'apply', fn: (d) => applyAdjust(d, change), key: m.key, seq: m.seq });
      } else if (m?.type === 'block') {
        setArranged({ block: m.block, device: m.device });
      } else if (m?.type === 'history' && arrangingRef.current) {
        dispatch({ t: m.act });
      } else if (m?.type === 'moveItem' && previewingRef.current && takenOnPreview(onPreviewMoveItemRef.current?.(m.id, m.key, m.from, m.to))) {
        // An item moved in the part of the preview shown instead of the draft: never the draft's copy of it.
        setSelected(m.id);
      } else if (m?.type === 'moveItem') {
        dispatch({ t: 'apply', fn: (d) => moveListItem(d, m.id, m.key, m.from, m.to) });
        setSelected(m.id);
      } else if (m?.type === 'addItem') {
        const section = canvasRef.current.sections.find((s) => s.id === m.id);
        const list = section && defs[section.type]?.fields.find((f) => f.key === m.key);
        if (list?.kind !== 'list') return;
        const has = section!.content[m.key];
        if (Array.isArray(has) && has.length >= list.max) return setToast({ text: `That is as many as fit here: ${list.max}.` });
        // The part of the page shown instead of the draft takes it (a second version being tried), or says why not.
        if (previewingRef.current && takenOnPreview(onPreviewAddItemRef.current?.(m.id, m.key, { ...emptyItem(list), ...m.values }))) return setSelected(m.id);
        dispatch({ t: 'apply', fn: (d) => updateSection(d, m.id, (s) => ({ ...s, content: { ...s.content, [m.key]: [...((s.content[m.key] as ListItem[] | undefined) ?? []), { ...emptyItem(list), ...m.values }] } })) });
        setSelected(m.id);
      } else if (m?.type === 'measured') {
        const section = canvasRef.current.sections.find((s) => s.id === m.id);
        if (!section) return;
        // A version being tried is on the preview: turning it would write that version over the page's own.
        if (previewingRef.current) return setToast({ text: 'Stop trying the other version first.' });
        const next = m.measured && toCanvas(section, m.measured);
        if (next === 'many') return setToast({ text: 'This section has too many things for a free canvas. Remove a few cards first.' });
        if (!next) return setToast({ text: 'Switch to Computer and try again: the page has to be shown full width.' });
        commit({ ...canvasRef.current, sections: canvasRef.current.sections.map((s) => (s.id === m.id ? next : s)) });
        setSelected(m.id);
        announce('Now a free canvas. Drag anything. Undo puts it back.');
      } else if (m?.type === 'addAt') {
        setMode('full');
        openAddRef.current({ before: m.before });
      } else if (m?.type === 'section') {
        sectionActRef.current(m.id, m.act);
      } else if (m?.type === 'site') {
        const panel = m.part === 'logo' ? (props.simpleLogo ? 'logo' : null) : panelIds.includes('menus') ? 'menus' : null;
        if (panel) show(panel);
      } else if (m?.type === 'quickAdd') {
        if (insertionRef.current?.quick.some(tile => tile.key === m.key)) addRef2.current(m.key);
      } else if (m?.type === 'insertAt') {
        const type = insertTypeRef.current;
        insertTypeRef.current = null;
        if (type) addRef2.current(type, { before: m.before });
      } else if (m?.type === 'insertCancelled') {
        insertTypeRef.current = null;
      } else if (m?.type === 'navMove' && mode === 'full') {
        navMoveRef.current(m.nav, m.from, m.to);
      } else if (m?.type === 'photo') {
        // A photo on the page was clicked: its section is open in the panel (on a phone, its tab), scroll to that photo's field and open its picker.
        setSelected(m.id);
        if (designerView) {
          setRailPanel(null);
          setPhotoFor(m.id);
        }
        setTab((t) => (t === 'page' ? 'settings' : t));
        // No picker to open (this part cannot be changed here, or its photos come from elsewhere): its settings say why.
        requestPhotoOpen(m, document, () => setSettingsOpen(true));
      }
    }
    window.addEventListener('message', onMessage);
    // The preview may have loaded (and said ready) before this listener existed, e.g. from cache: ask
    // again. A preview still loading ignores this and says ready by itself once it starts.
    send({ type: 'hello' });
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the site's own panels keep their ids for the editor's life
  }, [commit, send, mode, canvasMode, canPreview, openPreview, designerView, show]);

  useEffect(() => {
    if (ready.current) send({ type: 'arrange', on: arranging });
    if (!arranging) setArranged({ block: null, device: null });
  }, [arranging, send]);

  // The page editor's section bar, and the sections that must stay on the page.
  const fixed = doc.sections.filter((s) => defs[s.type]?.required).map((s) => s.id);
  // Only the page editor says these: the other two draw their own hints.
  const around = { words: designerView && pointAtWords && !leftPanel && !typing, message: designerView && !!toast, plain: designerView && (leftPanel === 'logo' || leftPanel === 'looks' || leftPanel === 'style'),
    // One thing at a time: a part's own buttons come with the step about parts, and "Add a part here" once the steps are over.
    calm: !designerView || !guideStep || guideStep === 'publish' ? null : guideStep === 'add' ? 'add' as const : 'touch' as const };
  const aroundRef = useRef(around);
  aroundRef.current = around;
  useEffect(() => {
    if (ready.current) send({ type: 'around', ...aroundRef.current });
  }, [around.words, around.message, around.plain, around.calm, send]);
  /** A copy is another of the same kind: never of the page's own part, nor past what a page may have. */
  /** Why this section can't be copied, or null. */
  const copyProblem = (s: Section): string | null => {
    const def = defs[s.type];
    if (!def || def.required) return 'This part can’t be copied.';
    // A version being tried is on the page: a copy would be of the other one.
    const locked = props.sectionLock?.(s);
    if (locked) return locked;
    const max = def.maxPerPage;
    if (max && doc.sections.filter((x) => x.type === s.type).length >= max) return max === 1 ? 'A page can have only one of these.' : `A page can have at most ${max} of these.`;
    return doc.sections.length >= MAX_SECTIONS ? `A page can have at most ${MAX_SECTIONS} sections.` : null;
  };
  const canCopy = (s: Section) => copyProblem(s) === null;
  const single = doc.sections.filter((s) => !canCopy(s)).map((s) => s.id);
  const easyRef = useRef({ on: designerView, fixed, single });
  easyRef.current = { on: designerView, fixed, single };
  const easyKey = `${fixed.join()}|${single.join()}`;
  useEffect(() => {
    if (ready.current) send({ type: 'easy', ...easyRef.current });
  }, [designerView, easyKey, send]);

  useEffect(() => {
    insertionRef.current = insertion;
    if (ready.current) send({ type: 'insertion', gap: insertion });
  }, [insertion, send]);

  // Words whose size can be picked on the page while they are typed.
  const sizes = Object.fromEntries(doc.sections.flatMap((s) => {
    const fallback = defs[s.type]?.layout.textSize ?? (SCALED_TEXT.has(s.type) ? 'M' : undefined);
    return fallback && !props.sectionLock?.(s) ? [[s.id, s.layout.textSize ?? fallback]] : [];
  }));
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;
  const sizesKey = JSON.stringify(sizes);
  useEffect(() => {
    if (ready.current) send({ type: 'textSizes', sizes: sizesRef.current });
  }, [sizesKey, send]);
  const pickSize = (id: string, size: string) => {
    const s = doc.sections.find((x) => x.id === id);
    // Picking the size it already has changes nothing.
    if (!s || sizesRef.current[id] === undefined || sizesRef.current[id] === size || !LAYOUT_OPTIONS.textSize.options.some((o) => o.value === size)) return;
    // The settings are usually closed while words are typed, so moved blocks going back is said on the page.
    if (changeLayout(s, 'textSize', size).reset) announce('Moved and resized blocks in this section went back to their places.');
    dispatch({ t: 'apply', fn: (d) => updateSection(d, id, (x) => changeLayout(x, 'textSize', size).section) });
  };
  const pickSizeRef = useRef(pickSize);
  pickSizeRef.current = pickSize;

  const onDraftChangeRef = useRef(props.onDraftChange);
  onDraftChangeRef.current = props.onDraftChange;
  useEffect(() => {
    docRef.current = doc;
    onDraftChangeRef.current?.(doc);
  }, [doc]);
  useEffect(() => {
    canvasRef.current = canvasDoc;
    if (ready.current) send({ type: 'doc', doc: canvasDoc, ack: h.seen });
  }, [canvasDoc, h.seen, send]);
  // The draft's site look, shown in the preview only (it reaches visitors when the page is published).
  const lookCssRef = useRef((d: PageDoc) => (d.look && props.lookCss ? props.lookCss(d.look) : ''));
  // Comparing against the current style only removes the preview stylesheet.
  // Keep the full draft intact through autosaves and reloads of the canvas.
  const pageChanges = useMemo(() => unpublished ? draftSummary(doc, live, defs) : { changes: [], changedIds: new Set<string>(), previousNames: [] }, [unpublished, doc, live, defs]);
  // The first steps above the editor (components/admin-ui/TourBar.tsx) hear what has been done, whichever way it was done.
  // Words count once the caret has left them: "Done" while they still type is not true. What counted already stays counted.
  const counted = useRef(false);
  const didNow = props.pagePath === '/' && !props.store ? stepsDid(doc, live).filter((s) => s !== 'words' || !typing || counted.current) : [];
  const did = didNow.join();
  useEffect(() => {
    counted.current = did.includes('words');
    // The empty list too: what was undone is not done.
    window.dispatchEvent(new CustomEvent(DID_EVENT, { detail: did ? did.split(',') : [] }));
  }, [did]);
  // Use one scope for the rendered preview, the confirmation and the request.
  // A style-only draft has no page changes to publish separately. A new logo is no style: it can go out without the colors.
  const mixedHome = props.pagePath === '/' && !props.store && !doc.policy && !!doc.look && (pageChanges.changes.length > 0 || doc.logo !== undefined);
  const comparingHome = mode === 'preview' && mixedHome && !includeStyle;
  /** Just published with new colors: the page behind keeps them while the site catches up. */
  const publishedLook = useRef<PageDoc['look']>(undefined);
  lookCssRef.current = (d: PageDoc) => { const look = comparingHome ? undefined : d.look ?? publishedLook.current; return look && props.lookCss ? props.lookCss(look) : ''; };
  const lookKey = JSON.stringify(comparingHome ? null : doc.look ?? null);
  useEffect(() => {
    if (ready.current) send({ type: 'css', css: lookCssRef.current(docRef.current) });
  }, [lookKey, send]);
  // The logo at the top of the preview: the draft's, or else the one visitors see.
  const shownLogo = doc.logo !== undefined ? doc.logo : props.siteLogo;
  const shownLogoRef = useRef(shownLogo);
  const logoKey = JSON.stringify(shownLogo);
  useEffect(() => {
    shownLogoRef.current = logoKey === undefined ? undefined : JSON.parse(logoKey) as PageDoc['logo'];
    if (ready.current && shownLogoRef.current !== undefined) send({ type: 'logo', logo: shownLogoRef.current });
  }, [logoKey, send]);
  useEffect(() => {
    selRef.current = selected;
  }, [selected]);
  // The phone hint goes by itself after a few seconds, or as soon as the owner leaves the page part.
  useEffect(() => {
    if (!phoneHint) return;
    if (tab !== 'page') {
      setPhoneHint(false);
      return;
    }
    const t = setTimeout(() => setPhoneHint(false), 8000);
    return () => clearTimeout(t);
  }, [phoneHint, tab]);

  const selectFromPanel = (id: string | null) => {
    setSelected(id);
    send({ type: 'select', id, scroll: true });
  };
  useEffect(() => {
    // Selection made on the page (or after adding): keep the preview's frame in step.
    if (ready.current) send({ type: 'select', id: selected });
  }, [selected, send]);

  const [stage, setStage] = useState({ w: 0, h: 0, stacked: false });
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const stacked = window.matchMedia(PHONE_QUERY);
    const ro = new ResizeObserver(([e]) => setStage({
      w: e.contentRect.width,
      h: e.contentRect.height,
      stacked: stacked.matches,
    }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);
  // The page editor shows the page as on a computer, or on a phone; on a phone's own screen, as it is there.
  const deviceW = canvasWidth(designerView && view === 'fit' && !stage.stacked ? 'desktop' : view, stage.w, stage.stacked);
  const framedPhone = view === 'phone' && stage.w >= deviceW + 48 && stage.h >= 320;
  const scale = stage.w && deviceW > stage.w ? stage.w / deviceW : 1;
  // The preview draws its section tab at 1 / scale, so the tab is the same size on screen however small the page is drawn.
  const zoomRef = useRef(scale);
  useEffect(() => {
    zoomRef.current = scale;
    if (ready.current) send({ type: 'zoom', scale });
  }, [scale, send]);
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
      while (inflight.current) await inflight.current.catch(() => {});
      if (holdSaves.current || d !== docRef.current) return false;
      const mine = epoch.current;
      const p = store.saveDraft(d);
      inflight.current = p;
      try {
        await p;
        if (mine === epoch.current) savedRef.current = d;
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
    if (same(doc, savedRef.current) && !inflight.current) {
      setSaving('idle');
      setStatus((previous) => (previous?.tone === 'error' ? null : previous));
      return;
    }
    setSaving('pending');
    const t = setTimeout(async () => {
      // Publish may have finished while this waited: it already stored this very page, so a draft
      // save now would only replace "Published." with "Draft saved" and leave a needless draft.
      await settle();
      if (holdSaves.current || doc !== docRef.current) return;
      if (same(doc, savedRef.current)) {
        setSaving('idle');
        return;
      }
      setSaving('saving');
      const sent = doc;
      try {
        if (!(await saveNow(sent))) return;
        savedRef.current = sent;
        if (docRef.current === sent) {
          setSaving('idle');
          setStatus({ tone: 'ok', text: 'Draft saved' });
        }
      } catch (e) {
        setSaving('error');
        setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not save the draft' });
      }
    }, 900);
    return () => clearTimeout(t);
  }, [doc, saveNow]);

  /** Saves the draft now, without waiting for the autosave: before going to another page. */
  const flushShared = shared.flush;
  /** Left while a slow save was still running: its end must not send the page again, or take them anywhere. */
  const leftSaving = useRef(false);
  /** The editor is off the screen (the browser's own Back): a save that ends later takes them nowhere. */
  const gone = useRef(false);
  const flush = useCallback(async () => {
    for (;;) {
      if (holdSaves.current) return false;
      if (inflight.current) await inflight.current.catch(() => {});
      if (holdSaves.current || leftSaving.current) return false;
      const beforeShared = docRef.current;
      if (!(await flushShared()) || holdSaves.current) return false;
      if (inflight.current) continue;
      if (beforeShared !== docRef.current) continue;
      const d = docRef.current;
      if (same(d, savedRef.current)) return true;
      setSaving('saving');
      try {
        if (!(await saveNow(d))) {
          if (!holdSaves.current && docRef.current !== d) continue;
          return false;
        }
        savedRef.current = d;
        setSaving('idle');
        setStatus({ tone: 'ok', text: 'Draft saved' });
        if (docRef.current === d) return true;
      } catch (e) {
        setSaving('error');
        setStatus({ tone: 'error', text: e instanceof EditConflictError ? e.message : `${e instanceof Error ? e.message : 'Could not save the draft'}. Stay on this page and try again.` });
        return false;
      }
    }
  }, [saveNow, flushShared]);

  // A failed draft save gets one automatic retry. Never retry a publish, a
  // shared section or an obsolete edit, and cancel the timer on a manual retry.
  const retried = useRef<PageDoc | null>(null);
  const [pausedDraft, setPausedDraft] = useState<PageDoc | null>(null);
  // A pending request can still finish. Only pause the retry of this exact revision.
  const canPauseSaveRetry = saving === 'saving' && shared.saving === 'idle' && !publishing && retried.current !== doc;
  const autoRetry = saving === 'error' && pausedDraft !== doc && retried.current !== doc && !publishing && shared.saving !== 'error';
  useEffect(() => {
    if (!autoRetry) return;
    const timer = window.setTimeout(() => {
      if (doc !== docRef.current || holdSaves.current || inflight.current || retried.current === doc) return;
      retried.current = doc;
      void flush();
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [autoRetry, doc, flush]);

  /** Leaves the editor for another address in the same app, once the draft is safe. */
  const go = useCallback(
    async (href: string) => {
      if (hasMenuChanges()) {
        if (!window.confirm('Leave without saving your menus? Choose Cancel to keep editing.')) {
          setMode('full');
          show('menus');
          return;
        }
        allowedMenuLeave.current = true;
      }
      const saved = await flush();
      if (leftSaving.current || gone.current) return;
      if (saved) {
        router.push(href);
        router.refresh();
      } else allowedMenuLeave.current = false;
    },
    [flush, router, hasMenuChanges, show]
  );
  /** ?panel=logo and ?panel=publish: Guided's logo panel, or the private preview that leads to Publish. */
  const openGuided = useCallback((panel: 'logo' | 'publish') => {
    if (designerRef.current) {
      if (panel === 'publish') setAsking(true);
      else show(panel);
      return;
    }
    setStyling(false);
    setLogoOpen(panel === 'logo');
    if (panel === 'publish') {
      setIncludeStyle(styleByDefault);
      setViewResult(false);
      setKeptStyle(false);
      setReturnToAdvanced(false);
    }
    setMode(panel === 'publish' ? 'preview' : 'simple');
  }, [styleByDefault, show]);

  // The guide asks for these on the open Home page without changing the address, so asking twice works.
  const { pagePath, simpleLogo } = props;
  const guide = useCallback(async (href: string) => {
    // The guide's steps on this page, each with the panel it needs, or none.
    if (designerRef.current && href === GUIDE_CLOSE) return setRailPanel(null);
    if (designerRef.current && (href.startsWith('guide:') || (href === LOGO_HREF && simpleLogo))) {
      setPreviewing(false);
      setSettingsOpen(false);
      // What the last step said is over.
      setToast(null);
      if (href === GUIDE_PUBLISH) { setDone(null); setPublishError(''); setAsking(true); return; }
      if (href === LOGO_HREF) return show('logo');
      setRailPanel(href === GUIDE_LOOKS ? (props.simpleStyle ? 'looks' : null) : null);
      // Something new goes after the part they were last on.
      if (href === GUIDE_ADD) openAddRef.current(null);
      else {
        setSelected(null);
        // The main photo and the main words are at the top, and that is where a visitor starts.
        const page = frameRef.current?.contentWindow;
        if (href === GUIDE_SECTIONS || href === GUIDE_PHOTO) page?.scrollTo({ top: 0, behavior: 'instant' });
        // On a phone the first photo is under the words: bring it up, so there is something to tap.
        const photo = href === GUIDE_PHOTO ? page?.document.querySelector('[data-sid] img')?.getBoundingClientRect() : null;
        if (page && photo && photo.bottom > page.innerHeight) page.scrollTo({ top: Math.min(photo.top, photo.bottom - page.innerHeight + 24), behavior: 'instant' });
      }
      return;
    }
    if (href === GUIDE_LOOKS && props.simpleStyle) {
      setLogoOpen(false);
      setStyling(true);
      setMode('simple');
      return;
    }
    if (href === GUIDE_ADD) return openAddRef.current(null);
    if (href === GUIDE_PUBLISH) { if (await flush()) openGuided('publish'); return; }
    // The part they are writing in stays open.
    if (href === GUIDE_CLOSE) { setStyling(false); setLogoOpen(false); return; }
    if (href === GUIDE_SECTIONS || href === GUIDE_PHOTO) {
      setStyling(false);
      setLogoOpen(false);
      // Only Guided has a list to go back to; the other views keep their selection.
      if (modeRef.current === 'simple') setSelected(null);
      return;
    }
    const panel = href === LOGO_HREF && simpleLogo ? 'logo' : href === PUBLISH_HREF ? 'publish' : null;
    if (!panel || pagePath !== '/' || hasMenuChanges()) return go(href);
    if (await flush()) openGuided(panel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- simpleStyle is there for the editor's life or not at all
  }, [go, pagePath, simpleLogo, hasMenuChanges, flush, openGuided, show]);
  useEffect(() => {
    if (!guideNavigation) return;
    guideNavigation.current = guide;
    return () => { if (guideNavigation.current === guide) guideNavigation.current = null; };
  }, [guide, guideNavigation]);

  // A query-only navigation keeps this editor mounted so browser Back cannot throw away an unsaved menu form.
  const priorPanel = useRef(props.initialPanel);
  const panelAllowed = !!props.initialPanel && panelIds.includes(props.initialPanel);
  useEffect(() => {
    if (props.initialPanel !== 'menus') return;
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-logo-and-notes]')?.focus());
    return () => cancelAnimationFrame(frame);
    // This handles an initial direct entry; the panel-change effect handles later navigations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (priorPanel.current === props.initialPanel) return;
    priorPanel.current = props.initialPanel;
    if (hasMenuChanges() && !allowedMenuLeave.current) {
      setStatus({ tone: 'info', text: 'Your unsaved menu edits are still open. Save them before leaving.' });
      show('menus');
      return;
    }
    allowedMenuLeave.current = false;
    setLogoOpen(false);
    if (designerRef.current) {
      setPreviewing(false);
      if (props.initialPanel === 'publish') setAsking(true);
      else if (ownPanel(props.initialPanel)) show(ownPanel(props.initialPanel)!);
      else setRailPanel(null);
    } else if (props.initialPanel === 'publish' || (props.initialPanel === 'logo' && props.simpleLogo)) {
      openGuided(props.initialPanel);
    } else if (props.initialPanel === 'looks' && props.simpleStyle) {
      modeBeforeLook.current = modeRef.current;
      setStyling(true);
      setMode('simple');
    } else if (props.initialPanel && panelAllowed) {
      modeBeforeLook.current = null;
      setStyling(false);
      show(props.initialPanel);
      if (props.initialPanel === 'menus') requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-logo-and-notes]')?.focus());
    } else {
      const previous = modeBeforeLook.current ?? modeRef.current;
      modeBeforeLook.current = null;
      setStyling(false);
      show('sections');
      setMode(previous === 'preview' ? 'simple' : previous);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ownPanel reads the same props
  }, [props.initialPanel, props.simpleStyle, props.simpleLogo, panelAllowed, hasMenuChanges, show, openGuided]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saving !== 'idle' || shared.saving !== 'idle' || hasMenuChanges()) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saving, shared.saving, hasMenuChanges]);

  // ── Undo / redo keys (outside text boxes, which have their own) ──
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (holdSaves.current) return;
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

  /**
   * Adds a section: at `spot` (the + on the page, or a drop on the page), else after the selected one.
   * `tile` is a section type, or "type:starter" for one of its starters (SectionDef.starters).
   */
  function add(tile: string, spot: { before: string | null } | null = addSpot) {
    const [type, starter] = tile.split(':');
    // "shared:<id>": a shared section, with its words as the editor has them now.
    const item = type === 'shared' ? shared.items.find((i) => i.id === starter) : undefined;
    if (type === 'shared' ? !item || !defs[item.type] : !defs[type]) return;
    const s: Section = item ? shared.sectionFor(item, newId()) : newSection(defs[type], starter);
    // The steps' own bar says it is done, and the same thing about its words: once is enough.
    if (designerView && guideStep !== 'add') announce(say('Added. Tap its words to write your own.'));
    commit(spot ? insertBefore(doc, spot.before, s) : insertAfter(doc, selected, s));
    setSelected(s.id);
    setAddSpot(null);
    if (designerView) {
      // The new section is what to look at: its words and photos are changed on the page. One that shows nothing until it
      // has an address (a map, a video) opens its settings.
      setRailPanel(null);
      setSettingsOpen(needsAddress(defs[s.type].fields));
      setTab('settings');
      setTimeout(() => send({ type: 'select', id: s.id, scroll: true }), 60);
      return;
    }
    // The new section's settings open on the right; the list shows where it went.
    setTab('settings');
    setRailPanel((p) => (p === 'add' ? 'sections' : p));
    requestAnimationFrame(() => send({ type: 'select', id: s.id, scroll: true }));
  }

  /** The place after the section in the middle of the window. */
  function afterInView(): { before: string | null } | null {
    const frame = frameRef.current;
    const page = frame?.contentDocument;
    if (!page || !frame.contentWindow) return null;
    const middle = frame.contentWindow.innerHeight / 2;
    const shown = [...page.querySelectorAll<HTMLElement>('[data-canvas-section]')];
    const at = shown.find((el) => el.getBoundingClientRect().bottom > middle) ?? shown.at(-1);
    const i = doc.sections.findIndex((s) => s.id === at?.dataset.sid);
    return i < 0 ? null : { before: doc.sections[i + 1]?.id ?? null };
  }

  /** The one way to add: the Add panel, remembering a spot picked with a + on the page. */
  function openAdd(spot: { before: string | null } | null) {
    setBrowse(false);
    setSectionQuery('');
    setAddGroup('');
    setShowLibrary(false);
    // Nothing picked: next to what they are looking at, not at the far end of the page.
    setAddSpot(spot ?? (designerView && !sel ? afterInView() : null));
    show('add');
  }
  // The preview's messages are handled in an effect that is set up once: it reaches these through refs.
  const openAddRef = useRef(openAdd);
  const addRef2 = useRef(add);
  /** The section bar's Edit, Copy and Delete; Copy is also "Make a copy" and Ctrl/Cmd+D. */
  const sectionAct = (id: string, act: 'edit' | 'delete' | 'copy') => {
    const s = doc.sections.find((x) => x.id === id);
    if (!s) return;
    if (act === 'copy') {
      if (holdSaves.current) return;
      const problem = copyProblem(s);
      if (problem) return setStatus({ tone: 'info', text: problem });
      const copy = duplicateSection(doc, id);
      announce('Copied. The copy is just below.');
      commit(copy.doc);
      setSelected(copy.id);
      // Once the preview has drawn it.
      setTimeout(() => send({ type: 'select', id: copy.id, scroll: true }), 60);
    } else if (act === 'edit') {
      setSelected(id);
      setRailPanel(null);
      setTab('settings');
      setSettingsOpen(true);
    } else if (!defs[s.type]?.required) {
      announce('Section deleted.');
      commit(removeSection(doc, id));
      setSelected(null);
      setSettingsOpen(false);
    }
  };
  const sectionActRef = useRef(sectionAct);
  // Ctrl/Cmd+D with a section selected and no words being typed (the preview has its own listener).
  useEffect(() => {
    if (canvasMode !== 'full') return;
    const onKey = (e: KeyboardEvent) => {
      const id = selRef.current;
      if (!id || !isCopyKey(e) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (!e.repeat) sectionActRef.current(id, 'copy');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canvasMode]);
  async function navMove(nav: string, from: number, to: number) {
    if (!props.onNavMove) return;
    if (hasMenuChanges()) {
      show('menus');
      setStatus({ tone: 'error', text: 'Finish and save your menu edits before moving links on the page.' });
      frameRef.current?.contentWindow?.location.reload();
      return;
    }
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
    sectionActRef.current = sectionAct;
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
            { key: d.type, label: d.label, alias: d.alias, description: d.description, full },
            ...(d.starters ?? []).map((st) => ({ key: `${d.type}:${st.id}`, label: st.label, alias: undefined, description: st.description, full })),
          ];
        }),
    }))
    .filter((g) => g.defs.length > 0);
  /** Shared sections this page may add: each once, and only kinds this page may have. */
  const onPage = refsIn(doc);
  const addableShared = shared.items
    .filter((i) => canShare(defs[i.type]) && allowedOn(defs[i.type], props.pageKind) && !onPage.includes(i.id))
    .map((i) => {
      const d = defs[i.type];
      const full = !!d.maxPerPage && (counts.get(d.type) ?? 0) >= d.maxPerPage;
      const where = i.usage.live.length ? `on ${i.usage.live.length} ${i.usage.live.length === 1 ? 'page' : 'pages'}` : 'not on a published page yet';
      return { key: `shared:${i.id}`, type: i.type, label: i.name, description: `${d.label}, ${where}.`, full };
    });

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
    // Into the page as it is then: a photo takes a while to come in, and other things may have changed meanwhile.
    if (!sel) return;
    // Taken off the page since: nothing changes, and nothing is said about it.
    if (!docRef.current.sections.some((s) => s.id === sel.id)) { saying.current = null; return; }
    dispatch({ t: 'apply', fn: (d) => (d.sections.some((s) => s.id === sel.id) ? updateSection(d, sel.id, fn) : d), key });
  }

  const index = sel ? doc.sections.indexOf(sel) : -1;
  const locked = !!selDef?.required;
  const canDuplicate = !!sel && canCopy(sel);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const from = doc.sections.findIndex((s) => s.id === e.active.id);
    const to = doc.sections.findIndex((s) => s.id === e.over!.id);
    commit(moveSection(doc, from, to));
  }

  // ── Publish, discard, history ──
  async function publish(keepStyle = false) {
    if (holdSaves.current) return;
    const sent = doc;
    // Where the page now lives (the site's address plus its path), for the confirmation. Without a known address the link is the path.
    const url = props.viewLink === false ? null : liveUrl(props.siteOrigin, props.pagePath);
    const address = shownAddress(url);
    const href = props.viewLink === false || props.offline ? null : url ?? props.pagePath;
    let ok = false;
    holdSaves.current = true;
    setPublishing(true);
    setDone(null);
    setPublishError('');
    setStatus({ tone: 'info', text: 'Publishing…' });
    try {
      await settle();
      epoch.current++;
      if (keepStyle && sent.look) {
        // A new logo is not a style: it goes out with the page.
        const { look, ...page } = noLogo(sent);
        const result = await store.publish(withLogo(page, sent), look);
        const left = noLogo(sent);
        ok = true;
        setStyleByDefault(false);
        // The server kept the complete document as a draft. Only the page
        // changed for visitors. A future style review must start from there.
        savedRef.current = left;
        setPublished(page);
        shared.pagePublished(page, props.pageName);
        props.onPublished?.(withLogo(page, sent));
        docRef.current = spent(docRef.current, { ...sent, look: undefined });
        dispatch({ t: 'logoDone', sent });
        if (result.versions) setVersions(result.versions);
        setSaving('idle');
        setStatus({ tone: 'ok', text: 'Published.' });
        setIncludeStyle(false);
        setKeptStyle(true);
        setDone({ tone: 'ok', text: publishedMessage({ page: props.pageName, address, note: publishNote }), href });
        return;
      }
      const json = { data: await store.publish(sent) };
      ok = true;
      // The first publish since the guide is done, whatever went out with it: the next look is a try-out.
      setStyleByDefault(false);
      setIncludeStyle(false);
      if (doc.look) {
        // The look is now the site style; the page itself keeps none. The preview reloads in the new style.
        const rest = spent(sent, sent);
        publishedLook.current = doc.look;
        // From the page as it is now: a photo may have come in while it published.
        docRef.current = spent(docRef.current, sent);
        dispatch({ t: 'reset', doc: docRef.current });
        setPublished(rest);
        shared.pagePublished(rest, props.pageName);
        savedRef.current = rest;
        frameRef.current?.contentWindow?.location.reload();
        setSaving('idle');
        if (json.data?.versions) setVersions(json.data.versions);
        setStatus({
          tone: 'ok',
          text: 'Published, with the new site style.',
        });
        setDone({ tone: 'ok', text: publishedMessage({ lead: 'Published, with the new site style.', page: props.pageName, address, note: publishNote }), href });
        props.onPublished?.(doc);
        return;
      }
      // The logo is the site's now, and the page itself keeps none: a later Publish must not bring it back.
      const kept = noLogo(sent);
      if (kept !== sent) {
        docRef.current = spent(docRef.current, sent);
        dispatch({ t: 'logoDone', sent });
      }
      setPublished(kept);
      props.onPublished?.(doc);
      shared.pagePublished(kept, props.pageName);
      savedRef.current = kept;
      setSaving('idle');
      if (json.data?.versions) setVersions(json.data.versions);
      const waitingNames = shared.items.filter((i) => sharedWaiting.includes(i.id)).map((i) => `“${i.name}”`);
      const note = [
        schedule ? `Your scheduled version still replaces it on ${when(schedule.at)}.` : publishNote,
        waitingNames.length
          ? `${waitingNames.join(' and ')} ${waitingNames.length === 1 ? 'has' : 'have'} changes of its own: publish ${waitingNames.length === 1 ? 'it' : 'them'} from that section.`
          : '',
      ]
        .filter(Boolean)
        .join(' ');
      setStatus({ tone: schedule || waitingNames.length ? 'info' : 'ok', text: 'Published.' });
      setDone({ tone: schedule || waitingNames.length ? 'info' : 'ok', text: publishedMessage({ page: props.pageName, address, note }), href });
    } catch (e) {
      setPublishError(e instanceof Error ? e.message : 'Please try again.');
      props.onPublishFailed?.(e instanceof LogoChangedError);
      setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not publish' });
    } finally {
      holdSaves.current = false;
      setPublishing(false);
      if (ok) {
        window.dispatchEvent(new Event(PUBLISHED_EVENT));
        // Publishing resets the live diff. Describe the submitted version, even
        // if the owner made another change while this request was in flight.
        const { changes } = pageChanges;
        const page = changes.length ? changes[0] + (changes.length > 1 ? ' and ' + (changes.length - 1) + ' more' : '') : '';
        const style = !keepStyle && sent.look ? 'All pages · ' + (props.describeLook?.(sent.look)?.split(' · ')[0] || 'Site style') : '';
        const logo = sent.logo === undefined ? '' : sent.logo ? 'New logo on every page' : 'Business name instead of a logo';
        setReceiptChanges([page, style, logo].filter(Boolean).join(' · '));
      }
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
    const ok = await store.unschedule().then(
      () => true,
      () => false
    );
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
    if (holdSaves.current) return;
    const back = live ?? initial.builtIn;
    const ask = live
      ? 'Throw away the changes you have not published? The page goes back to what visitors see now.'
      : 'Throw away your changes? The page goes back to how it started.';
    if (!window.confirm(ask)) return;
    holdSaves.current = true;
    await settle();
    epoch.current++;
    let discardError = '';
    const done = await store.discard().then(
      () => true,
      (e: unknown) => { discardError = e instanceof Error ? e.message : 'Could not discard the draft'; return false; }
    );
    holdSaves.current = false;
    if (!done) {
      setStatus({ tone: 'error', text: discardError });
      if (!same(docRef.current, savedRef.current)) void flush();
      return;
    }
    const backNow = shared.fresh(back);
    savedRef.current = backNow;
    dispatch({ t: 'reset', doc: backNow });
    setSaving('idle');
    setSelected(null);
    show('sections');
    setStatus({
      tone: 'ok',
      text: sharedWaiting.length
        ? 'Changes discarded. Shared sections keep their own unpublished changes: publish or change them in their section.'
        : 'Changes discarded',
    });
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
    commit(withLogo(shared.fresh(next), docRef.current));
    setSelected(null);
    show('sections');
    setStatus({ tone: 'info', text: 'Loaded into your draft. Publish to make it live, or Undo. Shared sections show as they are now.' });
  }

  function applyTemplate(t: GalleryTemplate) {
    // Undo brings the page back; visitors see nothing until Publish, and History keeps every published copy.
    const changed = doc.sections.length > 0 && !same(doc, live ?? initial.builtIn);
    if (changed && !window.confirm(`Replace your unpublished changes with the ${t.label} template? You can Undo.`)) return;
    commit(withLogo(structuredClone(t.doc), doc));
    tplRef.current?.close();
    setSelected(null);
    show('sections');
    setStatus({
      tone: 'info',
      text:
        (t.doc.look
          ? `${t.label} template loaded, with its colors and fonts. Both go live when you publish. Undo goes back.`
          : `${t.label} template loaded. Change any words or photos, then Publish. Undo goes back.`) + (t.note ? ` ${t.note}` : ''),
    });
  }

  const env: FieldEnv = {
    ImageField: props.ImageField,
    linkSuggestions: props.linkSuggestions,
    facts: props.facts,
    pageSections: pageSectionChoices(doc.sections, defs),
    onCompareText: setComparingText,
    folder: `page-${props.pagePath.replace(/\W+/g, '-') || 'home'}`,
  };
  const saveLabel =
    saving === 'pending' || saving === 'saving' || shared.saving === 'pending' || shared.saving === 'saving'
      ? retried.current === doc ? 'Saving again…' : 'Saving…'
      : shared.saving === 'error'
        ? shared.error
        : status?.text;

  const names = Object.fromEntries(doc.sections.map((s) => [s.id, sectionName(s, defs)]));
  const changedFromLive = !same(doc, live ?? initial.builtIn);
  const openSection = (id: string) => {
    selectFromPanel(id);
    if (designerView) sectionAct(id, 'edit');
    else setTab('settings');
  };
  const panelCtx: PanelContext = {
    doc,
    commit,
    forgetLogo: () => dispatch({ t: 'logoDone' }),
    logoOver: (over) => dispatch({ t: 'logoOver', over }),
    flush,
    go: (href) => void go(href),
    reloadPreview: () => new Promise<void>((done) => {
      const win = frameRef.current?.contentWindow;
      if (!win) return done();
      const heard = (e: MessageEvent) => { if (e.source === frameRef.current?.contentWindow && (e.data as { type?: string } | null)?.type === 'ready') finish(); };
      const finish = () => { window.removeEventListener('message', heard); clearTimeout(late); done(); };
      const late = setTimeout(finish, 8000);
      window.addEventListener('message', heard);
      win.location.reload();
    }),
    say: (tone, text) => setStatus({ tone, text }),
    show,
    openSection,
    fieldEnv: env,
  };
  const { contextRef } = props;
  useEffect(() => {
    if (contextRef) contextRef.current = panelCtx;
  });
  const found = useMemo(() => props.checks?.(doc) ?? [], [props, doc]);
  const fixes = found.filter((c) => c.level === 'fix');
  /** Opens a check's section (or its own fix), from the Checks panel or the note before Publish. */
  const openCheck = (c: PageCheck) => {
    if (c.section) openSection(c.section);
    else c.fix?.run();
  };
  const checkList = (list: PageCheck[], showActions = false, suggestionFor?: (id: string) => React.ReactNode) => (
    <Choices as="ul" noun="checks" className={styles.checks}>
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
          {suggestionFor?.(c.id) ?? (showActions && props.checkAction?.(c, panelCtx))}
        </li>
      ))}
    </Choices>
  );

  const phonePart = active === 'page' ? 'stage' : active === 'settings' ? 'right' : 'left';
  const allTiles = [...addable.flatMap((g) => g.defs), ...addableShared];
  const groups = [
    { name: 'Words & pictures', items: addable.find(g => g.group === 'content')?.defs ?? [] },
    { name: 'Shop', items: addable.find(g => g.group === 'shop')?.defs ?? [] },
    { name: 'Shared', items: addableShared },
  ].filter(g => g.items.length);
  const search = sectionQuery.trim().toLowerCase();
  const popular = splitTiles(addable.find(group => group.group === 'content')?.defs ?? []).common
    .filter(tile => !tile.full);
  const tiles = search ? allTiles.filter(t => [t.label, 'alias' in t ? t.alias : '', t.description].join(' ').toLowerCase().includes(search))
    : browse ? groups.find(g => g.name === addGroup)?.items ?? [] : popular.slice(0, 3);

  // Menus have their own Save button. Keep the same keyed form across tools and preview.
  const hasPagesPanel = extraPanels.some(panel => panel.id === 'pages');
  const backToTools = () => {
    returnTool.current = leftPanel;
    show('tools');
  };
  useLayoutEffect(() => {
    if (leftPanel !== 'tools' || !returnTool.current) return;
    toolButtonRefs.current.get(returnTool.current)?.focus();
    returnTool.current = null;
  }, [leftPanel]);
  const templatesButton = props.templates?.length ? (
    <button type="button" className={styles.secondary} onClick={() => {
      setTplOpen(true);
      tplRef.current?.showModal();
    }} aria-haspopup="dialog">
      <SquaresFour /> Templates
    </button>
  ) : null;
  const menus = openedMenus && extraPanels.find((panel) => panel.id === 'menus');
  const menuPanel = menus && (
    <aside key="site-menus" ref={menuRef} hidden={mode !== 'full' || leftPanel !== 'menus'} className={`${styles.panel} ${styles.left}`} aria-label="Menus">
      {designerView ? (
        <div className={panelCss.panelHead}>
          <h2>Menu and footer</h2>
          <button type="button" className={panelCss.done} aria-label="Close" title="Close" onClick={() => setRailPanel(null)}><X size={20} weight="bold" aria-hidden="true" /></button>
        </div>
      ) : <button type="button" className={styles.backTools} onClick={backToTools}>
        <ArrowLeft aria-hidden /> Editor tools
      </button>}
      <div className={styles.extra}>{menus.render(panelCtx)}</div>
    </aside>
  );

  const offlineUpdate = props.offline && props.viewLink !== false;
  const previewLabel = unpublished ? offlineUpdate ? 'Preview update' : 'Preview & publish' : 'Preview';
  const movingSections = movingId ? doc.sections.filter(section => !section.hidden) : [];
  const movingIndex = movingSections.findIndex(section => section.id === movingId);
  const neighbor = movingIndex > 0 ? movingSections[movingIndex - 1] : movingSections[1];
  const positionHint = neighbor && movingIndex >= 0
    ? (movingIndex ? 'After ' : 'Before ') + names[neighbor.id] : '';
  const canUndoMove = !!movingId && movingId === h.past.at(-1)?.movedId;
  // The rendered width, not the scaled iframe's internal width, determines which tools fit.
  const inlineTools = canvasMode === 'full' && stage.w >= 620 && view !== 'phone';
  const toolbarPreview = inlineTools && canPreview && !typing && !movingId && selected && selected === finishedTyping
    ? previewLabel : null;
  const compactMove = canvasMode === 'full' && stage.w > 0 && stage.w < 540;
  const toolbarUndo = (inlineTools || compactMove) && canUndoMove ? movingId : null;
  const moveResult = toolbarUndo ? positionHint : null;
  const typingUndo = canvasMode === 'full' && (typing || !!toolbarPreview) && !!selected && !!h.past.length;
  useEffect(() => {
    if (canvasReady) send({ type: 'sectionTools', preview: toolbarPreview, undoId: toolbarUndo, moveResult, typingUndo });
  }, [canvasReady, send, toolbarPreview, toolbarUndo, moveResult, typingUndo]);
  const unchanged = offlineUpdate ? 'No changes to review.' : 'No changes to publish.';
  const recovery = usePageRecovery(props.store ? '' : api, doc, savedRef, saving, same, commit);
  // A protected page can be reopened after a failed save, once no request can overwrite it.
  const canLeaveCopy = saving === 'error' && !inflight.current && recovery.backedUp &&
    shared.saving === 'idle' && !publishing && !holdSaves.current;
  /** A save is running, and this browser holds a copy of the page as it is. */
  const savingWithCopy = useRef(false);
  savingWithCopy.current = !!inflight.current && recovery.backedUp && shared.saving === 'idle' && !publishing && !holdSaves.current && !hasMenuChanges();
  /** Gone already (the browser's own Back): nothing takes them somewhere else afterwards. */
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; clearTimeout(leaving.current); };
  }, []);
  function leaveEditor(to: string = props.backHref) {
    if (holdSaves.current) return;
    if (canLeaveCopy && docRef.current === doc && !hasMenuChanges()) {
      retried.current = doc;
      setPausedDraft(doc);
      router.push(to);
      return;
    }
    // A save that takes long never holds anyone here: the copy in this browser is offered when they come back.
    clearTimeout(leaving.current);
    const waited = leaving.current = setTimeout(() => {
      if (!savingWithCopy.current || docRef.current !== doc) return;
      leftSaving.current = true;
      retried.current = doc;
      setPausedDraft(doc);
      router.push(to);
    }, 2500);
    void go(to).finally(() => clearTimeout(waited));
  }
  // Guided and canvas views remount the header. Keep keyboard focus on the chosen view.
  const viewButtons = useRef<HTMLDivElement>(null);
  const switchingView = useRef(false);
  useLayoutEffect(() => {
    if (!switchingView.current) return;
    switchingView.current = false;
    viewButtons.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
  }, [mode, active, designer]);
  const designerRef = useRef(designer);
  designerRef.current = designer;
  /** The other ways of editing keep their own preview size (often Fit to screen). */
  function enterDesigner() {
    setMode('full');
    setDesigner(true);
    setRailPanel(null);
    setSettingsOpen(false);
    setPreviewing(false);
    setView('fit');
  }
  const chooseEditorRef = useRef(chooseEditor);
  chooseEditorRef.current = chooseEditor;
  useEffect(() => {
    // Someone who picked another way to edit on this browser gets it back (not when a link asks for a panel).
    const other = rememberedView();
    if (other && !props.initialPanel) chooseEditorRef.current(other);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the editor opens
  }, []);
  function chooseEditor(next: EditorView) {
    switchingView.current = next !== 'designer';
    rememberView(next);
    setMovingId(null);
    setTyping(false);
    setArrange(false);
    setPreviewing(false);
    setMode(next === 'guided' ? 'simple' : 'full');
    setDesigner(false);
    if (next === 'page') setTab('page');
    if (next === 'advanced') show(styling ? 'style' : sel ? 'settings' : 'sections');
    if (next === 'designer') enterDesigner();
    setStyling(false);
    setLogoOpen(false);
  }
  const publication = !published && (props.notLive || props.notPublic) ? 'Not published yet' : unpublished ? 'Unpublished changes' : sharedWaiting.length ? 'Shared section not published' : 'Published';
  const currentView: EditorView = designer && mode !== 'simple' ? 'designer' : mode === 'simple' ? 'guided' : active === 'page' ? 'page' : 'advanced';
  const editorMode = <EditorMode controls={viewButtons} name={props.pageName}
    current={currentView}
    openPages={hasPagesPanel ? () => show('pages') : undefined}
    publication={publication}
    choose={chooseEditor} />;
  if (mode !== 'full') {
    const failed = saving === 'error' || shared.saving === 'error';
    const message = publishing
      ? offlineUpdate ? 'Updating page…' : 'Publishing…'
      : failed || status?.tone === 'error' || saving !== 'idle' || shared.saving !== 'idle'
        ? saveLabel
        : unpublished
          ? props.store
            ? 'Saved in this tab only.'
            : teamSave
          : status?.text.startsWith('Published')
            ? status.text
            : unchanged;
    return (
      <div>
        {menuPanel}
        {recovery.prompt}
        <SimpleEditor
          backedUp={recovery.backedUp && shared.saving === 'idle'}
          name={props.pageName}
          viewResult={viewResult}
          keptStyle={keptStyle}
          receiptChanges={receiptChanges}
          receipt={done}
          sectionLock={selLock}
          showResult={() => {
            if (keptStyle) {
              setKeptStyle(false);
              setStatus(null);
              setViewResult(true);
            } else setViewResult(true);
          }}
          siteName={props.siteName}
          offline={props.offline}
          offlineMessage={props.offlineMessage}
          autoRetry={autoRetry}
          canPauseSaveRetry={canPauseSaveRetry}
          pauseRetry={() => setPausedDraft(doc)}
          paused={pausedDraft === doc}
          currentLook={props.currentLook}
          lookDescription={doc.look && props.describeLook?.(doc.look)}
          changes={pageChanges.changes}
          previousNames={pageChanges.previousNames}
          changedIds={pageChanges.changedIds}
          addSection={() => { setMode('full'); openAdd(null); }}
          editorMode={editorMode}
          doc={doc}
          defs={defs}
          env={env}
          now={now}
          top={props.top}
          backLabel={props.backLabel ?? 'Pages'}
          leave={() => leaveEditor()}
          selected={sel}
          original={!h.past.length && sel && !sel.shared ? live?.sections.find(s => s.id === sel.id && !s.shared) : undefined}
          choose={selectFromPanel}
          patch={(change, key) => {
            if (sel && !selLock) dispatch({ t: 'apply', fn: (d) => updateSection(d, sel.id, change), key: key ? `${sel.id}:${key}` : undefined });
          }}
          openStyle={props.pagePath === '/' && props.simpleStyle ? () => setStyling(true) : undefined}
          stylePanel={styling ? props.simpleStyle?.(panelCtx) : logoOpen ? props.simpleLogo?.(panelCtx) : null}
          closeStyle={() => { setStyling(false); setLogoOpen(false); }}
          undo={h.past.length ? () => dispatch({ t: 'undo' }) : undefined}
          homeOnly={comparingHome}
          previewHomeOnly={only => {
            setIncludeStyle(!only);
            // They said no to the look: it is not chosen for them again.
            if (only) setStyleByDefault(false);
          }}
          preview={mode === 'preview'}
          returnMode={!returnToAdvanced ? 'Guided editor' : designer ? 'Page editor' : active === 'page' ? 'Full canvas' : 'Advanced'}
          setPreview={(on) => {
            setIncludeStyle(styleByDefault);
            setViewResult(false);
            if (on) setKeptStyle(false);
            if (on) setReturnToAdvanced(false);
            else if (status?.text.startsWith('Published')) setStatus(null);
            setMode(on ? 'preview' : returnToAdvanced ? 'full' : 'simple');
          }}
          frame={<iframe ref={frameRef} src={props.canvasUrl} title={`${props.pageName}, preview`} />}
          status={keptStyle ? 'Published.' : message ?? ''}
          failed={failed}
          retry={() => { retried.current = doc; setPausedDraft(null); void flush(); }}
          publish={() => void publish()}
          publishPageOnly={mixedHome
            ? () => void publish(true) : undefined}
          publishing={publishing}
          unpublished={unpublished}
          warnings={fixes}
          fixLabel={fixButtonLabel(fixes.length)}
          openChecks={() => show('checks')}
          scheduled={schedule ? when(schedule.at) : undefined}
          shared={!!sharedWaiting.length}
          sample={props.viewLink === false}
        />
      </div>
    );
  }

  const undo = (
    <button type="button" title="Undo (Ctrl+Z or ⌘Z)"
      disabled={!h.past.length} onClick={() => dispatch({ t: 'undo' })}>
      <ArrowUUpLeft /> Undo
    </button>
  );
  const saveFailed = saving === 'error' || shared.saving === 'error';
  const saveStatus = saveFailed
    ? (recovery.backedUp && shared.saving === 'idle' ? 'Save interrupted. Copy saved in this browser. To recover it, open Pages and reopen this page. ' : 'Not saved yet. Your edits are still here. ') + saveLabel
    : !props.store && (saveLabel === 'Saving…' || saveLabel === 'Saving again…')
      ? <SaveProgress backedUp={recovery.backedUp && shared.saving === 'idle'} retrying={saveLabel === 'Saving again…'}
          paused={pausedDraft === doc} pauseRetry={canPauseSaveRetry ? () => setPausedDraft(doc) : undefined} />
      : !props.store && (saveLabel === 'Draft restored' || saveLabel === 'Draft saved' || (!saveLabel && unpublished))
        ? teamSave : saveLabel || (unpublished ? 'Draft saved' : unchanged);
  const askAi = props.ai ? (
    <AskAi
      ai={props.ai}
      doc={doc}
      kind={props.pageKind}
      selected={sel ? { id: sel.id, name: sectionName(sel, defs) } : null}
      onResult={(next, summary) => {
        // Shared sections went to Ask AI as links only: their words come back from this page as it is.
        commit(withLogo(restoreShared(next, doc), doc));
        setStatus({ tone: 'info', text: `${summary} It is in your draft; Undo takes it back.` });
      }}
    />
  ) : null;
  const openHistory = () => {
    setHistOpen(true);
    histRef.current?.showModal();
  };
  /** Delete asks first, and Undo brings the section back. */
  const deleteSelected = () => {
    if (!sel || !window.confirm(`Delete “${names[sel.id]}”? You can Undo.`)) return;
    commit(removeSection(doc, sel.id));
    setSelected(null);
  };
  // ── Parts every way of editing shares ──
  const stageParts = (
    <>
      <div className={styles.stage} ref={stageRef}>
        <div
          className={styles.device}
          data-view={view}
          data-framed={framedPhone || undefined}
          style={{
            width: !stage.w && view === 'fit' ? '100%' : deviceW,
            height: stage.h ? (stage.h - (framedPhone ? 48 : 0)) / scale : '100%',
            transform: `scale(${scale})`,
          }}
        >
          <iframe ref={mountCanvas} src={props.canvasUrl} title={`${props.pageName}, preview`} className={styles.frame} />
        </div>
        {!canvasReady && <div className={styles.canvasLoading} role="status">
          <strong>Loading {props.pageName} preview…</strong>
          <button type="button" className={styles.secondary} onClick={() => frameRef.current?.contentWindow?.location.reload()}>Reload preview</button>
        </div>}
        {insertDrag && <div className={styles.stageCover} aria-hidden="true" />}
        {/* Phone only (hidden above 900px in the CSS): tapping the page only selects, so say once where the fields are. */}
        {phoneHint && sel && tab === 'page' && (
          <div className={styles.phoneHint} role="status" data-phone-hint="">
            <span>Tap Edit to change this</span>
            <button type="button" className={styles.primary} onClick={() => { setPhoneHint(false); setTab('settings'); }}>Edit</button>
            <button type="button" className={styles.iconBtn} onClick={() => setPhoneHint(false)} aria-label="Dismiss"><X size={14} /></button>
          </div>
        )}
      </div>
      {insertDrag && !dropHint && (
        <div className={styles.tileGhost} aria-hidden="true" style={{ transform: `translate(${insertDrag.x + 14}px, ${insertDrag.y + 14}px)` }}>
          <Plus aria-hidden /> {insertDrag.label}
        </div>
      )}
    </>
  );
  const sharedParts = sel && selDef && (
    <>
            {sharing && !sel.shared && (designerView || active !== 'page') && (
              <ShareForm
                key={sel.id}
                initialName={names[sel.id] ?? ''}
                onCancel={() => setSharing(false)}
                onShare={async (name) => {
                  try {
                    const item = await shared.create(name, sel);
                    commit(updateSection(doc, sel.id, (x) => ({ ...x, shared: item.id })));
                    setSharing(false);
                    setStatus({ tone: 'ok', text: `“${item.name}” is shared. Add it to other pages from Add → Shared sections.` });
                    return null;
                  } catch (e) {
                    return e instanceof Error ? e.message : 'Could not share it';
                  }
                }}
              />
            )}
            {sel.shared && (() => {
              const item = shared.items.find((i) => i.id === sel.shared);
              if (!item) return null;
              return (
                <SharedNote
                  item={item}
                  waiting={shared.waiting(item.id)}
                  busy={sharedBusy}
                  onPublish={async () => {
                    const live = item.usage.live;
                    // Home is kept at the edge for a minute (lib/edge-cache.ts).
                    const home = live.includes('Home') ? ' (Home within a minute)' : '';
                    const where = live.length ? `It changes ${live.join(', ')} now${home}.` : 'No published page shows it yet.';
                    if (!window.confirm(`Publish “${item.name}”? ${where}`)) return;
                    setSharedBusy(true);
                    try {
                      await shared.publish(item.id);
                      setStatus({ tone: 'ok', text: live.length ? `“${item.name}” published: ${live.join(', ')} show it now${home}.` : `“${item.name}” published.` });
                    } catch (e) {
                      setStatus({ tone: 'error', text: e instanceof Error ? e.message : 'Could not publish the shared section' });
                    } finally {
                      setSharedBusy(false);
                    }
                  }}
                  onUnlink={() => {
                    commit(updateSection(doc, sel.id, unlinkSection));
                    setStatus({ tone: 'info', text: `This page has its own copy now; “${item.name}” is unchanged elsewhere. Publish the page to show it. Undo goes back.` });
                  }}
                />
              );
            })()}
    </>
  );
  /** Says a photo changed. What it shows is asked for in the photo's settings and before Publish, not in passing: testers did not know what the question here was for. */
  const sayPhoto = (f: SectionDef['fields'][number], before: unknown, after: unknown) => {
    // While the step is about a photo, its bar says "Done!" and has the way back beside it: one answer, not two.
    if (!designerView || !selDef || (guideStep === 'photos' && !(f.kind === 'image' && !after))) return;
    if (f.kind === 'image' && !after) return announce('Photo removed.');
    if (f.kind === 'image' ? String(after) : f.kind === 'list' && changedPhoto(before, after)) announce('Photo changed.', undefined, f.kind === 'image' ? String(after) : undefined);
  };
  const fieldOf = (f: SectionDef['fields'][number]) => sel && selDef && (
                  <Field
                    key={`${sel.id}-${f.key}`}
                    def={f}
                    value={sel.content[f.key]}
                    env={env}
                    // A new photo starts centred again, and what the old photo showed is not said of it.
                    onChange={(v: FieldValue) => { sayPhoto(f, sel.content[f.key], v); patchSel((s) => ({ ...s, content: { ...s.content, [f.key]: v, ...(f.kind === 'image' ? newPhoto(f.key, selDef.fields, s.content[f.key], v) : {}) } }), `${sel.id}:${f.key}`); }}
                    focus={sel.content[focusKey(f.key)]}
                    onFocus={(v) => patchSel((s) => ({ ...s, content: { ...s.content, [focusKey(f.key)]: v } }), `${sel.id}:${focusKey(f.key)}`)}
                    // From the photo library: its description comes along when it has one.
                    onPick={f.kind === 'image' ? (url, alt) => {
                      if (alt) { if (guideStep !== 'photos') announce('Photo changed.', undefined, url); }
                      else sayPhoto(f, sel.content[f.key], url);
                      patchSel((s) => ({ ...s, content: { ...s.content, [f.key]: url, ...newPhoto(f.key, selDef.fields, s.content[f.key], url, alt) } }), `${sel.id}:${f.key}`);
                    } : undefined}
                  />
  );
  // In the page editor a field few people need waits under More options until it holds something.
  const waits = (f: SectionDef['fields'][number]) => designerView && !!f.rare && !rareHeld.has(f.key);
  const shownFields = selDef?.fields.filter((f) => !waits(f)) ?? [];
  const contentFields = sel && selDef && !selLock && selDef.fields.length > 0 && (
                <ContentFields def={{ ...selDef, fields: shownFields }} key={sel.id}>
                {shownFields.map(fieldOf)}
                </ContentFields>
  );
  const controls = selDef ? layoutControls(selDef) : [];
  const layoutSegments = (list: typeof controls) => sel && selDef && !selLock && (
    <>
                {list.map((c) => (
                  <Segmented
                    key={`${sel.id}-${c.key}`}
                    label={c.label}
                    help={c.help}
                    value={sel.layout[c.key] ?? c.fallback}
                    options={c.options}
                    onChange={(v) => {
                      if (v === (sel.layout[c.key] ?? c.fallback)) return;
                      // A new arrangement puts its moved and resized blocks back (lib/builder/adjust.ts).
                      setLayoutReset(changeLayout(sel, c.key, v).reset ? `${sel.id}:${c.key}` : null);
                      patchSel((s) => changeLayout(s, c.key, v).section);
                    }}
                  />
                ))}
                {list.some((c) => layoutReset === `${sel.id}:${c.key}`) && !isAdjusted(sel) && (
                  <p className={styles.note} role="status">
                    Moved and resized blocks in this section went back to the new layout&rsquo;s places. Undo brings them back.
                  </p>
                )}
    </>
  );
  // In the page editor, Text size is with the words; the other choices wait under More options.
  const wordsSize = controls.filter((c) => c.key === 'textSize');
  const moreLayout = designerView ? controls.filter((c) => c.key !== 'textSize') : controls;
  const layoutFields = layoutSegments(moreLayout);
  const moreFields = sel && selDef && !locked && !selLock && (
              <MoreOptions key={`${sel.id}-more`} set={hasAdvancedSet(sel)}>
                {designerView && layoutControls(selDef).length > 0 && <section className={styles.group} aria-label="Size, shape and spacing"><h3 className={styles.groupTitle}>Size, shape and spacing</h3>{layoutFields}</section>}
                {selDef.fields.filter(waits).map(fieldOf)}
                <WhenFields
                  key={`${sel.id}-when`}
                  id={`when-${sel.id}`}
                  show={sel.show}
                  now={now}
                  onChange={(next) =>
                    patchSel((s) => {
                      const { show: _old, ...rest } = s;
                      void _old;
                      return next ? { ...rest, show: next } : rest;
                    }, `${sel.id}:show`)
                  }
                />
                <AnchorField
                  key={`${sel.id}-anchor`}
                  id={`anchor-${sel.id}`}
                  value={sel.anchor}
                  onChange={(next) =>
                    patchSel((s) => {
                      const { anchor: _old, ...rest } = s;
                      void _old;
                      return next ? { ...rest, anchor: next } : rest;
                    }, `${sel.id}:anchor`)
                  }
                />
              </MoreOptions>
  );
  const dialogs = (
    <>
      {/* ── History ── */}
      <dialog ref={histRef} className={styles.dialog} aria-labelledby="hist-title">
        <div className={styles.dialogHead}>
          <h2 id="hist-title" className={styles.panelTitle}>
            History
          </h2>
          <button type="button" className={styles.iconBtn} onClick={() => histRef.current?.close()} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <p className={styles.help}>
          Every time you publish, a copy is kept (the last {KEEP_VERSIONS}). Loading one puts it in your draft; visitors see it only after you publish.
        </p>
        <Choices noun="versions" as="ul" className={styles.versions}>
          {histOpen &&
            versions.map((v, i) => (
              <li key={v.id}>
                <span>
                  {when(v.createdAt)}
                  {i === 0 && published ? ' (live now)' : ''}
                </span>
                <button type="button" className={styles.secondary} onClick={() => loadVersion(v.id)}>
                  Load
                </button>
              </li>
            ))}
          <li>
            <span>The original layout</span>
            <button type="button" className={styles.secondary} onClick={() => loadVersion('builtin')}>
              Load
            </button>
          </li>
        </Choices>
      </dialog>

      {/* ── Templates ── */}
      {!!props.templates?.length && (
        <dialog ref={tplRef} className={`${styles.dialog} ${styles.tplDialog}`} aria-labelledby="tpl-title">
          {tplOpen && (
            <TemplateGallery
              templates={props.templates}
              categories={props.templateCategories ?? []}
              previewUrl={(key) => `${props.canvasUrl}${props.canvasUrl.includes('?') ? '&' : '?'}template=${encodeURIComponent(key)}`}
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
            <h2 id="sched-title" className={styles.panelTitle}>
              Schedule
            </h2>
            <button type="button" className={styles.iconBtn} onClick={() => schedRef.current?.close()} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          {schedule ? (
            <>
              <p className={styles.note}>
                The scheduled version goes live on <strong>{when(schedule.at)}</strong> and replaces what visitors see then, even if you publish other
                changes before that.
              </p>
              {draftNotScheduled && (
                <p className={styles.note}>Your draft has changes that are not in the scheduled version. Save the schedule again to include them.</p>
              )}
            </>
          ) : (
            <p className={styles.help}>
              Your draft, as it is now, goes live by itself at the time you pick. You can keep editing; later changes are not included unless you schedule
              again.
            </p>
          )}
          <div className={styles.field}>
            <label htmlFor="sched-at" className={styles.label}>
              Goes live on
            </label>
            <input id="sched-at" type="datetime-local" className={styles.input} value={schedAt} onChange={(e) => setSchedAt(e.target.value)} />
            <p className={styles.help}>Your own time zone.</p>
          </div>
          {schedError && (
            <p className={styles.schedError} role="alert">
              {schedError}
            </p>
          )}
          <div className={styles.schedActions}>
            <button type="submit" className={styles.primary} disabled={scheduling}>
              {schedule ? (draftNotScheduled ? 'Schedule this draft instead' : 'Change the time') : 'Schedule'}
            </button>
            {schedule && (
              <button type="button" className={styles.secondary} onClick={cancelScheduled} disabled={scheduling}>
                Cancel the schedule
              </button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );

  if (designerView) {
    const railItems: RailItem[] = [
      { id: 'add', label: 'Add' },
      { id: 'sections', label: 'Parts' },
      ...(ownPanel('looks') ? [{ id: ownPanel('looks')!, label: 'Colors' }] : []),
      ...(props.simpleLogo ? [{ id: 'logo', label: 'Logo' }] : []),
      ...(hasPagesPanel ? [{ id: 'pages', label: 'Pages' }] : []),
    ];
    const others = extraPanels.filter((p) => !['pages', 'style'].includes(p.id));
    const canSee = props.viewLink !== false && (published || !props.notLive);
    const more: MoreItem[] = [
      ...(canSee ? [{ label: 'See my site', icon: <Eye size={20} aria-hidden="true" />, href: props.pagePath }] : []),
      ...(props.checks ? [{ label: fixes.length ? `Check this page: ${fixesLabel(fixes.length)}` : 'Check this page', icon: <CheckCircle size={20} aria-hidden="true" />, onSelect: () => show('checks') }] : []),
      ...others.map((p) => ({ label: p.id === 'menus' ? 'Menu and footer' : p.label, icon: p.icon, onSelect: () => show(p.id) })),
      ...(props.moreItems ?? []).map((m) => ({ ...m, dialog: true })),
      ...(props.templates?.length ? [{ label: 'Start from a ready-made page', icon: <SquaresFour size={20} aria-hidden="true" />, dialog: true, group: 'This page', onSelect: () => { setTplOpen(true); tplRef.current?.showModal(); } }] : []),
      { label: 'Move and resize things freely', icon: <ArrowsOutCardinal size={20} aria-hidden="true" />, group: props.templates?.length ? undefined : 'This page', onSelect: () => { setArrange(true); setRailPanel(null); setSettingsOpen(false); } },
      { label: schedule ? `Goes out ${when(schedule.at)}` : 'Publish later', icon: <Timer size={20} aria-hidden="true" />, dialog: true, onSelect: openSchedule },
      { label: 'Older versions', icon: <ClockCounterClockwise size={20} aria-hidden="true" />, dialog: true, onSelect: openHistory },
      ...(changedFromLive && !publishing ? [{ label: 'Throw away my changes', icon: <Trash size={20} aria-hidden="true" />, danger: true, onSelect: () => void discard() }] : []),
      { label: 'Guided: one section at a time', icon: <List size={20} aria-hidden="true" />, group: 'Other ways to edit', onSelect: () => chooseEditor('guided') },
      { label: 'Full canvas: only the page', icon: <Browser size={20} aria-hidden="true" />, onSelect: () => chooseEditor('page') },
      { label: 'Advanced: all settings', icon: <Wrench size={20} aria-hidden="true" />, onSelect: () => chooseEditor('advanced') },
    ];
    const plainStatus = saveFailed ? (recovery.backedUp && shared.saving === 'idle' ? 'Not saved yet. A copy is safe in this browser.' : 'Not saved yet. Your changes are still here.')
      : saving !== 'idle' || shared.saving !== 'idle' ? 'Saving…'
      : props.viewLink === false ? 'Saved in this tab only'
      : publishable || sharedWaiting.length ? 'Saved. Only you can see it'
      // On the site, but the site itself is closed: "on your site" alone would sound like everyone can see it.
      : props.notPublic ? (published === initial.published && !openAsked ? (guideStep ? 'Only you can see your site' : say('Only you can see it. Tap words to change them')) : 'Published. Your site is not open yet')
      : 'Saved. On your site';
    const closePanel = () => {
      setRailPanel(null);
      setAddSpot(null);
      if (leftPanel) requestAnimationFrame(() => (document.querySelector<HTMLButtonElement>(`[data-rail="${leftPanel === 'style' ? 'looks' : leftPanel}"]`)
        ?? document.querySelector<HTMLButtonElement>('[aria-controls="designer-more"]'))?.focus());
    };
    // The keyboard goes back to the page, where the section is.
    const closeSettings = () => {
      setSettingsOpen(false);
      requestAnimationFrame(() => frameRef.current?.focus());
    };
    const place = insertion && doc.sections.length ? (() => {
      const shown = doc.sections.filter((s) => !s.hidden);
      const before = shown[insertion.index - 1];
      return before ? `Goes after “${names[before.id]}”` : 'Goes at the top of the page';
    })() : say('Tap one to add it');
    const panelTitle = leftPanel === 'add' ? 'Add a part' : leftPanel === 'sections' ? 'Parts of this page' : leftPanel === 'looks' || leftPanel === 'style' ? 'Colors and style'
      : leftPanel === 'logo' ? 'Your logo' : leftPanel === 'checks' ? 'Check this page' : leftPanel === 'menus' ? 'Menu and footer' : extraPanels.find((p) => p.id === leftPanel)?.label ?? '';
    const head = (title: string, close: () => void) => (
      <div className={panelCss.panelHead}>
        <h2>{title}</h2>
        <button type="button" className={panelCss.done} aria-label="Close" title="Close" onClick={close}><X size={20} weight="bold" aria-hidden="true" /></button>
      </div>
    );
    const showSettings = settingsOpen && !!sel && !!selDef && !previewing;
    const photoOnly = !showSettings && !!sel && !!selDef && photoFor === sel.id && !previewing;
    return (
      <ShowAllChoices.Provider value>
        <div className={styles.editor} data-page-editor="" data-designer="" data-panel={leftPanel ?? 'none'} data-phone="designer"
          data-typing={typing || undefined} data-resizing={resizing || undefined} data-placing={!!(dropHint || insertDrag) || undefined}
          data-settings={showSettings ? '' : undefined} data-previewing={previewing || undefined}
          style={props.top ? ({ '--editor-top': `${props.top}px` } as React.CSSProperties) : undefined}>
          {recovery.prompt}
          <DesignerBar
            backLabel={props.backLabel ?? 'Exit'}
            onBack={() => leaveEditor(props.exitHref)}
            pageName={props.pageName}
            openPages={hasPagesPanel && (!guideStep || guideStep === 'publish') ? () => { if (leftPanel === 'pages') closePanel(); else show('pages'); } : undefined}
            pagesOpen={leftPanel === 'pages'}
            status={plainStatus}
            tone={saveFailed ? 'error' : undefined}
            saving={!saveFailed && (saving !== 'idle' || shared.saving !== 'idle')}
            retry={saveFailed ? () => void flush() : undefined}
            phone={view === 'phone'}
            setPhone={(on) => {
              setView(on ? 'phone' : 'fit');
              // The part they are on, or the top, where a visitor starts: never the middle of something.
              requestAnimationFrame(() => requestAnimationFrame(() => {
                if (selected) send({ type: 'select', id: selected, scroll: true });
                else frameRef.current?.contentWindow?.scrollTo({ top: 0, behavior: 'instant' });
              }));
            }}
            previewing={previewing}
            setPreviewing={(on) => {
              const win = frameRef.current?.contentWindow;
              // A visitor starts at the top. Coming back, the owner is where they left, in the size they had.
              if (on) {
                beforePreview.current = { view, top: win?.scrollY ?? 0 };
                setRailPanel(null);
              } else if (beforePreview.current) setView(beforePreview.current.view);
              const top = on ? 0 : beforePreview.current?.top ?? 0;
              setPreviewing(on);
              setArrange(false);
              requestAnimationFrame(() => requestAnimationFrame(() => win?.scrollTo({ top, behavior: 'instant' })));
            }}
            undo={h.past.length ? () => dispatch({ t: 'undo' }) : undefined}
            redo={h.future.length ? () => dispatch({ t: 'redo' }) : undefined}
            ai={askAi}
            publishLabel={offlineUpdate ? 'Update' : 'Publish'}
            published={!!published && !publishable && !sharedWaiting.length}
            closed={!props.notPublic ? undefined : openAsked || props.openEarly || props.viewLink === false ? 'wait' : 'ask'}
            canPublish={publishable && canPreview}
            publishing={publishing}
            publish={() => { setDone(null); setPublishError(''); if (canPreview) setAsking(true); else void flush(); }}
            more={more}
          />
          <DesignerRail items={railItems} pressed={(id) => leftPanel === id || (id === 'looks' && leftPanel === 'style')}
            choose={(id) => {
              if (leftPanel === id) closePanel();
              else if (id === 'add') openAdd(null);
              else show(id);
            }} />
          {menuPanel}
          <aside hidden={!leftPanel || leftPanel === 'menus'} key={'panel-' + leftPanel} className={`${styles.panel} ${styles.left}`} aria-label={panelTitle || 'Panel'}>
            {head(panelTitle, closePanel)}
            {leftPanel === 'add' && (
              <SectionPicker defs={defs} has={doc.sections.map((s) => s.type)} content={addable.find((g) => g.group === 'content')?.defs ?? []} shop={addable.find((g) => g.group === 'shop')?.defs ?? []}
                shared={addableShared} where={insertDrag ? dropHint || `Drag “${insertDrag.label}” onto your page` : place} dragging={insertDrag?.type} onAdd={add} onDragStart={startTile}
                canvasUrl={props.canvasUrl} lookCss={() => lookCssRef.current(docRef.current)} />
            )}
            {leftPanel === 'sections' && (
              <SectionList selected={selected} add={() => openAdd(null)}
                rows={doc.sections.map((s) => {
                  const kind = defs[s.type]?.label ?? s.type;
                  return { id: s.id, kind, heading: names[s.id] === kind ? undefined : names[s.id], tag: s.hidden ? 'Hidden' : rowWhen(s, now)?.label };
                })}
                choose={(id) => {
                  if (small()) setRailPanel(null);
                  selectFromPanel(id);
                  // A hidden section is not on the page: its settings are where it can be shown again.
                  if (doc.sections.find((s) => s.id === id)?.hidden) sectionAct(id, 'edit');
                }}
                move={(from, to) => commit(moveSection(doc, from, to))} />
            )}
            {leftPanel === 'looks' && (
              <div className={styles.extra}>
                {props.simpleStyle?.(panelCtx)}
                {extraPanels.some((p) => p.id === 'style') && <button type="button" className={panelCss.wideButton} onClick={() => show('style')}>More colors and fonts</button>}
              </div>
            )}
            {leftPanel === 'logo' && <div className={styles.extra}>{props.simpleLogo?.(panelCtx)}</div>}
            {extraPanels.map((p) => p.id !== 'menus' && leftPanel === p.id ? <div key={p.id} className={styles.extra}>{p.render(panelCtx)}</div> : null)}
            {leftPanel === 'checks' && props.checks && (
              <section className={styles.extra} aria-label="Checks">
                <p className={panelCss.help}>Things that could stop people finding or reading this page.</p>
                {found.length === 0 ? <p className={styles.checksDone}>Nothing to fix. Good job!</p> : (
                  props.checksAction?.(found, panelCtx, (suggestionFor) => checkList([...fixes, ...found.filter((c) => c.level === 'tip')], true, suggestionFor))
                  ?? checkList([...fixes, ...found.filter((c) => c.level === 'tip')], true)
                )}
              </section>
            )}
          </aside>
          {stageParts}
          {(showSettings || photoOnly) && (
            <aside key={sel.id} ref={settingsRef} className={`${styles.panel} ${styles.right}`} data-unseen={photoOnly || undefined} aria-label="Section settings">
              {head(selDef.label, closeSettings)}
              {selLock && <p className={styles.note} role="note" data-section-lock>{selLock}</p>}
              {sel.hidden && <p className={styles.note}>Hidden. People who visit don’t see this part.</p>}
              {selDef.group === 'shop' && <p className={styles.note}>This part fills itself in from your shop and classes. You can change the words around it here.</p>}
              {sharedParts}
              {contentFields && <section className={styles.group} aria-label="Words, pictures and links">{contentFields}{wordsSize.length > 0 && layoutSegments(wordsSize)}</section>}
              {arranging && !selLock && (
                <PositionPanel section={sel} device={arranged.device} block={arranged.block?.sid === sel.id ? arranged.block : null} report={arranged}
                  adjustable={!!selDef.adjustable && !sel.hidden} command={(command: ArrangeCommand) => send({ type: 'arrangeCommand', command })} />
              )}
              {moreFields}
              {props.sectionExtra?.(sel)}
              {!locked && !selLock && !sel.hidden && !previewing && defs.canvas && canTurn(sel) && (
                <div className={panelCss.tools} role="group" aria-label="Move things anywhere">
                  <button type="button" onClick={() => send({ type: 'measure', id: sel.id })}><ArrowsOutCardinal size={18} aria-hidden="true" /> Turn into a free canvas</button>
                </div>
              )}
              <div className={panelCss.tools} role="group" aria-label="This section">
                <button type="button" disabled={!canDuplicate} title={canDuplicate ? undefined : copyProblem(sel) ?? undefined} onClick={() => sectionAct(sel.id, 'copy')}><Copy size={18} aria-hidden="true" /> Make a copy</button>
                {!locked && <button type="button" onClick={() => patchSel((s) => ({ ...s, hidden: !s.hidden }))}>
                  {sel.hidden ? <Eye size={18} aria-hidden="true" /> : <EyeSlash size={18} aria-hidden="true" />} {sel.hidden ? 'Show it' : 'Hide it'}
                </button>}
                {shared.ready && canShare(selDef) && !sel.shared && (
                  <button type="button" aria-expanded={sharing} onClick={() => setSharing((v) => !v)}><Browsers size={18} aria-hidden="true" /> Use on more pages</button>
                )}
                {!locked && <button type="button" data-danger="" onClick={() => sectionAct(sel.id, 'delete')}><Trash size={18} aria-hidden="true" /> Delete</button>}
              </div>
            </aside>
          )}
          {arranging && (
            <div className={panelCss.arranging} role="note">
              <span>Drag anything to move it. Drag a corner to make it bigger or smaller.</span>
              <button type="button" onClick={() => setArrange(false)}>Done</button>
            </div>
          )}
          {toast && !previewing && <EditorToast key={toast.text + (toast.step ?? '')} text={toast.text} next={toast.next} close={() => setToast(null)}
            undo={toast.step !== undefined && toast.step === h.past.length ? () => dispatch({ t: 'undo' }) : undefined} />}
          <PublishDialog open={asking} close={() => { setAsking(false); setDone(null); }}
            pageName={props.pageName} changed={publishable} look={!!doc.look} logo={doc.logo === undefined ? undefined : doc.logo ? 'new' : 'gone'}
            publish={() => void publish()} publishWithoutLook={mixedHome && !styleByDefault ? () => void publish(true) : undefined}
            busy={publishing} error={publishError}
            done={done && {
              note: props.viewLink === false ? 'Only the sample in this tab has changed.' : offlineUpdate ? 'Visitors see it as soon as you open your site.' : props.notPublic ? (openAsked ? `We are still getting your site ready. ${OPEN_TIME} You get an email when everyone can visit.` : props.openEarly ? 'Visitors can’t come in yet. Publish your Home page too, and we can open your site.' : 'Only you can see it for now. Open it when you are happy with it.')
                : [`People who visit now see your new ${props.pageName} page.`, schedule ? `Your planned version replaces it on ${when(schedule.at)}.` : ''].filter(Boolean).join(' '),
              href: props.viewLink !== false && !props.offline ? props.pagePath : null,
            }}
            asItIs={!unpublished} offline={offlineUpdate} notPublic={props.notPublic} openHref={props.notPublic && !openAsked && !props.openEarly && props.viewLink !== false ? '/admin/open' : undefined}
            openSteps={!openAsked && !props.openEarly}
            openNote={openAsked ? `We are still getting your site ready. ${OPEN_TIME}` : props.openEarly ? 'Your site can open after your Home page is published too.' : 'Then we check your site and open it to everyone. You get an email when it is open.'} onAsked={() => setAskedNow(true)} sample={props.viewLink === false} warnings={fixes}
            fix={(c) => { setAsking(false); openCheck(c); }}
            empty={!doc.sections.some((s) => isShowing(s, now))}
            scheduled={schedule ? when(schedule.at) : undefined}
            sharedWaiting={sharedWaiting.length ? `${shared.items.filter((i) => sharedWaiting.includes(i.id)).map((i) => `“${i.name}”`).join(' and ')} is on more than one page. Publish it from its own settings.` : undefined}
            policy={!!doc.policy} />
          {dialogs}
        </div>
      </ShowAllChoices.Provider>
    );
  }
  return (
    <div
      className={styles.editor}
      data-page-editor=""
      data-panel={active}
      data-moving={movingId || undefined}
      data-typing={typing || undefined}
      data-resizing={resizing || undefined}
      data-quick={!!insertion?.quick.length && !showLibrary || undefined}
      data-placing={!!(dropHint || insertDrag) || undefined}
      data-settings={sel ? '' : undefined}
      data-phone={phonePart}
      style={props.top ? ({ '--editor-top': `${props.top}px` } as React.CSSProperties) : undefined}
    >
      {recovery.prompt}
      <header className={styles.topBar}>
        <button type="button" onClick={() => leaveEditor()}>
          <ArrowLeft /> {props.backLabel ?? 'Pages'}
        </button>
        {editorMode}
        {!movingId && !typingUndo && undo}
      </header>
      {movingId && <p className={styles.typingNote}>
        {canUndoMove && !toolbarUndo ? <span className={styles.moveNotice}>
          <strong className={styles.movePosition} role="status">Moved · {positionHint}</strong>
          <button type="button" className={styles.secondary} onClick={() => send({ type: 'undoMovingSection', id: movingId })}>
            <ArrowUUpLeft aria-hidden /> Undo move
          </button>
        </span> : <>
          {!moveResult && positionHint && <strong className={styles.movePosition}>{positionHint}</strong>}
          Drag or tap an arrow to move one place.
        </>}
      </p>}
      {typing && <p className={styles.typingNote}>Type on the page. Preview to check your draft.</p>}
      {resizing && <p className={styles.typingNote}>Resize the link, then tap Done resizing.</p>}
      {active === 'page' && !typing && !movingId && !resizing && (
        <div className={styles.canvasView}>
          <p>{say('Tap words to type. Tap a section to move it.')}</p>
          <label>
            Preview size
            <select value={view} onChange={e => setView(e.target.value as CanvasSize)}>
              <option value="fit">Fit to screen</option>
              <option value="desktop">Computer</option>
              <option value="phone">Phone</option>
            </select>
          </label>
        </div>
      )}
      <nav className={styles.actionsNav} aria-label="Editor parts" data-canvas={active === 'page' || undefined}>
        <button type="button" className={styles.canvasTab} aria-pressed={active === 'page'} onClick={() => show('page')}>Page</button>
        <button type="button" aria-pressed={active === 'sections' || active === 'settings'} onClick={() => show('sections')}>
          Sections
        </button>
        <button type="button" aria-pressed={active === 'add'} onClick={() => openAdd(null)}>
          <Plus /> Add
        </button>
        <button type="button" aria-pressed={!['sections', 'settings', 'add', 'style', 'checks'].includes(active)} onClick={() => show('tools')}>
          Tools
        </button>
        {extraPanels.some(panel => panel.id === 'style') && (
          <button type="button" className={styles.styleTab} aria-pressed={active === 'style'} onClick={() => show('style')}>Style</button>
        )}
        {props.checks && (
          <button type="button" aria-pressed={active === 'checks'} onClick={() => show('checks')}>
            Checks{fixes.length > 0 && <>
              <b className={styles.badge} aria-hidden="true">{badgeText(fixes.length)}</b>
              <span className="sr-only"> ({fixesLabel(fixes.length)})</span>
            </>}
          </button>
        )}
      </nav>
      <footer className={styles.bottomBar}>
        <span role="status" aria-live="polite" data-tone={status?.tone}>
          {saveStatus}
        </span>
        {active === 'settings' && sel && !typing && !movingId && saving !== 'error' && shared.saving !== 'error' &&
          <FormScroll key={sel.id} area={settingsRef} />}
        {(saving === 'error' || shared.saving === 'error') && (
          <button type="button" className={styles.primary} onClick={() => void flush()}>
            Try saving again
          </button>
        )}
        <button
          type="button"
          data-preview-action=""
          onMouseDown={e => { if (typing) e.preventDefault(); }}
          className={toolbarPreview || typing || movingId || active === 'add' || !unpublished ? styles.secondary : styles.primary}
          hidden={!canPreview}
          onClick={openPreview}
        >
          <Eye /> {previewLabel}
        </button>
        {active === 'page' && (
          <button type="button" className={styles.onPage} onClick={() => show(sel ? 'settings' : 'sections')}>
            <Browser /> {sel ? 'Section options' : 'Section list'}
          </button>
        )}
      </footer>

      {menuPanel}
      <aside hidden={leftPanel === 'menus'} key={'tools-' + leftPanel} className={`${styles.panel} ${styles.left}`} aria-label="Editing tools">
        {leftPanel === 'tools' && (
          <Tasks label="Tools" names={['Site', 'Page', 'History']}>
            <>
              <h2 className={styles.panelTitle}>Design and navigation</h2>
              <div className={styles.toolList}>
                <Choices noun="site tools" className={styles.toolList} upcoming={[...extraPanels.map(p => p.label), ...(!hasPagesPanel && props.templates?.length ? ['Templates'] : [])]}>
                  {extraPanels.map((p) => (
                    <button type="button" key={p.id} ref={button => {
                      if (button) toolButtonRefs.current.set(p.id, button);
                      else toolButtonRefs.current.delete(p.id);
                    }} data-style-tool={p.id === 'style' || undefined} onClick={() => show(p.id)}>
                      {p.icon} {p.id === 'pages' && templatesButton ? 'Pages and templates' : p.label}
                      {p.dot?.(doc) && <small>In draft</small>}
                    </button>
                  ))}
                  {!hasPagesPanel && templatesButton}
                </Choices>
              </div>
              {!extraPanels.length && !props.templates?.length && (
                <p className={styles.help}>This sample has no site settings. Choose Page for more tools.</p>
              )}
            </>
            <>
              <h2 className={styles.panelTitle}>Page tools</h2>
              <Choices noun="page tools" className={styles.toolList}>
                {props.moreItems?.map((m) => (
                  <button key={m.label} type="button" onClick={m.onSelect} aria-haspopup="dialog">
                    {m.icon} {m.label}
                  </button>
                ))}
                {props.checks && (
                  <button type="button" onClick={() => show('checks')}>
                    Checks{fixes.length ? ' · ' + fixes.length + ' to review' : ''}
                  </button>
                )}
                <button type="button" onClick={openSchedule} aria-haspopup="dialog">
                  <Timer /> {schedule ? 'Scheduled for ' + when(schedule.at) : 'Schedule'}
                </button>
                {props.viewLink !== false && (published || !props.notLive) && (
                  <a href={props.pagePath} target="_blank" rel="noreferrer">
                    <Eye /> View page
                  </a>
                )}
              </Choices>
              {askAi}
              <div role="group" aria-label="Canvas size" className={styles.sizes}>
                <button type="button" aria-pressed={view === 'fit'} onClick={() => setView('fit')}>Fit to screen</button>
                <button type="button" aria-pressed={view === 'desktop'} onClick={() => setView('desktop')}>
                  <Desktop /> Computer
                </button>
                <button type="button" aria-pressed={view === 'phone'} onClick={() => setView('phone')}>
                  <DeviceMobile /> Phone
                </button>
              </div>
            </>
            <div className={styles.toolList}>
              <button type="button" disabled={!h.future.length} onClick={() => dispatch({ t: 'redo' })}>
                <ArrowUUpRight /> Redo
              </button>
              <button type="button" onClick={openHistory} aria-haspopup="dialog">
                <ClockCounterClockwise /> Previous versions
              </button>
              {changedFromLive && (
                <button type="button" className={styles.danger} onClick={discard}>
                  <Trash /> Discard changes
                </button>
              )}
            </div>
          </Tasks>
        )}
        {extraPanels.some((p) => p.id === leftPanel) || leftPanel === 'checks' ? (
          <button type="button" className={styles.backTools} onClick={backToTools}>
            <ArrowLeft aria-hidden /> Editor tools
          </button>
        ) : null}
        {leftPanel === 'add' && (
          <section className={styles.insert} aria-label="Add a section" data-quick={!!insertion?.quick.length && !showLibrary || undefined}>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Add a section</h2>
            </div>
            <div className={styles.libraryPrompt}>
              <p>Choose a section at the purple line on your page.</p>
              <p>Choose More sections for the full list or press Esc to cancel.</p>
            </div>
            <div className={styles.where}>
              {insertDrag && <strong>Adding {insertDrag.label} · Esc to cancel</strong>}
              <p>{insertDrag ? dropHint || 'Drag onto the page to choose a spot.' : <><strong>{insertion?.label}</strong><span className={styles.tapTip}>Choose a section below to put it here.</span></>}</p>
              {!insertDrag && <span className={styles.dragTip}>Click to add here or drag to place on the page.</span>}
              {!insertDrag && !addSpot && insertion && insertion.index > 0 && (
                <button type="button" className={styles.secondary} onClick={() => {
                  setShowLibrary(true);
                  setAddSpot({ before: doc.sections[0].id });
                }}>Change to top of page</button>
              )}
              {insertion?.alternative && !insertDrag && (
                <button type="button" className={styles.secondary} onClick={() => setAddSpot(null)}>
                  {insertion.alternative} instead
                </button>
              )}
            </div>
            <label className={styles.label} htmlFor="search-sections">Find a section</label>
            <input id="search-sections" className={styles.input} type="search" placeholder="Find sections to add" aria-label="Find sections to add"
              value={sectionQuery} onChange={e => setSectionQuery(e.target.value)} />
            {search && !tiles.length && <p role="status">No matches. Try a shorter name.</p>}
            <p className={styles.help}>
              <span className={styles.hintPointer}>Click one to add it, or drag it onto the page where you want it.</span>
              <span className={styles.hintTouch}>Tap one to add it.</span>
            </p>
            {!search && browse && <div className={styles.toolList}>
              <button type="button" onClick={() => addGroup ? setAddGroup('') : setBrowse(false)}>
                <ArrowLeft /> {addGroup ? 'All categories' : 'Popular sections'}
              </button>
              {addGroup ? <strong>{addGroup}</strong> : groups.map(g =>
                <button key={g.name} type="button" onClick={() => setAddGroup(g.name)}>{g.name}</button>)}
            </div>}
            <Choices key={search + '/' + addGroup} noun="sections to add" as="ul" className={styles.tiles}>
              {tiles.map((t) => (
                <li key={t.key}>
                  <button
                    type="button"
                    className={styles.tile}
                    data-start={!browse && !search && t.key === 'text' || undefined}
                    data-dragging={insertDrag?.type === t.key || undefined}
                    disabled={t.full}
                    onClick={() => add(t.key)}
                    onPointerDown={(e) => startTile(e, t.key, t.label)}
                  >
                    <span className={styles.tileIcon}>{props.tileIcon?.('type' in t && typeof t.type === 'string' ? t.type : t.key) ?? <Plus />}</span>
                    <span className={styles.tileText}>
                      <strong>{t.label}{'alias' in t && typeof t.alias === 'string' && <span className={styles.alias}> ({t.alias})</span>}</strong>
                      <span>{t.full ? 'Already on this page.' : t.description}</span>
                    </span>
                    <span className={styles.tileGrip} aria-hidden="true"><DotsSixVertical size={18} />Drag</span>
                  </button>
                </li>
              ))}
            </Choices>
            {!search && !browse && allTiles.length > tiles.length &&
              <button type="button" className={styles.secondary} onClick={() => setBrowse(true)}>More sections</button>}
          </section>
        )}

        {(leftPanel === 'sections' || leftPanel === 'page') && (
          <>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Sections</h2>
            </div>
            <p className={styles.help}>Click words on the page to type. Drag a section by its name or use its arrows to move it.</p>
            {doc.look && props.lookCss && (
              <div className={styles.lookNote} role="note">
                <p>
                  This draft also changes the <strong>site style</strong>: colors, fonts and buttons on every page, when you publish.
                </p>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    const { look: _dropped, ...rest } = doc;
                    void _dropped;
                    commit(rest);
                    setStatus({ tone: 'info', text: 'Keeping the current site style. Undo brings the new style back.' });
                  }}
                >
                  Keep the current style
                </button>
              </div>
            )}
            <DndContext id="page-sections" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={doc.sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                <Choices noun="sections" as="ol" initialIndex={index} labels={doc.sections.map((s) => names[s.id])} className={styles.rows}>
                  {doc.sections.map((s) => (
                    <Row
                      key={s.id}
                      s={s}
                      name={names[s.id]}
                      when={rowWhen(s, now)}
                      selected={s.id === selected}
                      locked={!!defs[s.type]?.required}
                      onSelect={() => {
                        selectFromPanel(s.id);
                        setTab('settings');
                      }}
                      onToggle={() => commit(updateSection(doc, s.id, (x) => ({ ...x, hidden: !x.hidden })))}
                    />
                  ))}
                </Choices>
              </SortableContext>
            </DndContext>
            {doc.sections.length === 0 && <p className={styles.help}>No sections yet. Add one to start.</p>}
            <button type="button" className={`${styles.secondary} ${styles.addBelow}`} onClick={() => openAdd(null)}>
              <Plus size={14} aria-hidden="true" /> Add a section
            </button>
            <p className={styles.help}>Only you can see hidden sections in this list.</p>
          </>
        )}

        {extraPanels.map((p) =>
          p.id !== 'menus' && leftPanel === p.id ? (
            <div key={p.id} className={styles.extra}>
              {p.id === 'pages' && templatesButton}
              {p.render(panelCtx)}
            </div>
          ) : null
        )}

        {leftPanel === 'checks' && props.checks && (
          <section className={styles.extra} aria-label="Checks">
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Checks</h2>
            </div>
            <p className={styles.help}>
              What could stop people finding this page or reading all of it. Fixes matter most; tips help searches and shared links.
            </p>
            {found.length === 0 ? <p className={styles.checksDone}>Nothing to fix on this page.</p> : (
              props.checksAction?.(found, panelCtx, (suggestionFor) => checkList([...fixes, ...found.filter((c) => c.level === 'tip')], true, suggestionFor))
              ?? checkList([...fixes, ...found.filter((c) => c.level === 'tip')], true)
            )}
          </section>
        )}
      </aside>

      {stageParts}

      {/* ── Settings: only while a section is selected (on a phone, the Edit tab) ── */}
      <aside key={sel?.id} ref={settingsRef} className={`${styles.panel} ${styles.right}`} aria-label="Section settings">
        {movingId && sel && <div className={styles.movingHelp}>
          <h2 className={styles.panelTitle}>Move section</h2>
          <strong>{sectionName(sel, defs)}</strong>
          {!moveResult && positionHint && <p role="status">{canUndoMove && 'Moved · '}{positionHint}</p>}
          {canUndoMove && !toolbarUndo && <button type="button" className={styles.secondary}
            onClick={() => send({ type: 'undoMovingSection', id: movingId })}>
            <ArrowUUpLeft aria-hidden /> Undo move
          </button>}
          <p>Drag the handle or use the arrows to move one place. With the handle focused, press ↑ or ↓. Choose Done moving to finish.</p>
        </div>}
        {typing && <div className={styles.typingHelp}>
          <h2 className={styles.panelTitle}>Editing text</h2>
          <p>Type directly on the page. Press Ctrl+Z (⌘Z on Mac) to undo.</p>
          {sel && <strong>{sectionName(sel, defs)}</strong>}
          <p>Choose <strong>Done typing</strong> or press Esc to edit another part of the page.</p>
          <p>Preview checks your draft without publishing it.</p>
        </div>}
        {!sel || !selDef ? (
          <div className={styles.none}>
            <p>{say('Tap a section on the page, or in Sections, to change it.')}</p>
            <p className={styles.help}>{say('You can also tap any text on the page and type.')}</p>
          </div>
        ) : (
          <>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>{selDef.label}{selDef.alias && <span className={styles.alias}> ({selDef.alias})</span>}</h2>
              <button type="button" className={styles.iconBtn} onClick={() => {
                selectFromPanel(null);
                setTab('page');
              }} aria-label="Close settings" title="Close settings">
                <X size={16} />
              </button>
            </div>
            {/* Each button has a short visible name under its icon (its accessible name starts with those words) and a longer
                tooltip on hover and keyboard focus; icons alone were guesswork (UX council, editor E05). */}
            <div className={styles.secTools}>
              <button type="button" className={`${styles.iconBtn} ${styles.toolNamed}`} onClick={() => commit(moveSection(doc, index, index - 1))} disabled={index <= 0} aria-label="Up: move this section up" title="Move this section up" data-tip="Move up"><ArrowUp size={16} aria-hidden="true" /><span className={styles.toolName} aria-hidden="true">Up</span></button>
              <button type="button" className={`${styles.iconBtn} ${styles.toolNamed}`} onClick={() => commit(moveSection(doc, index, index + 1))} disabled={index >= doc.sections.length - 1} aria-label="Down: move this section down" title="Move this section down" data-tip="Move down"><ArrowDown size={16} aria-hidden="true" /><span className={styles.toolName} aria-hidden="true">Down</span></button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.toolNamed}`}
                disabled={!canDuplicate}
                aria-label="Duplicate this section"
                data-tip={canDuplicate ? 'Add a copy below' : 'Not now'}
                title={canDuplicate ? 'Add a copy of this section below it' : copyProblem(sel) ?? undefined}
                onClick={() => {
                  const r = duplicateSection(doc, sel.id);
                  commit(r.doc);
                  if (r.id) setSelected(r.id);
                }}
              >
                <Copy size={16} aria-hidden="true" />
                <span className={styles.toolName} aria-hidden="true">Duplicate</span>
              </button>
              {shared.ready && canShare(selDef) && !sel.shared && (
                // Opens ShareForm: name it and it becomes a shared section, the same on every page that adds it. Not a link
                // or a social share, so a stack of pages, not the share/network glyph.
                <button type="button" className={`${styles.iconBtn} ${styles.toolNamed}`} onClick={() => setSharing((v) => !v)} aria-expanded={sharing} aria-label="Reuse this section on other pages" data-tip="Use on other pages" title="Make this a shared section: add it to other pages too">
                  <Browsers size={16} aria-hidden="true" />
                  <span className={styles.toolName} aria-hidden="true">Reuse</span>
                </button>
              )}
              <button type="button" className={`${styles.iconBtn} ${styles.toolNamed}`} onClick={() => patchSel((s) => ({ ...s, hidden: !s.hidden }))} aria-label={sel.hidden ? 'Show this section to visitors' : 'Hide this section from visitors'} data-tip={sel.hidden ? 'Show to visitors' : 'Hide from visitors'} title={sel.hidden ? 'Show to visitors' : 'Hide from visitors'} disabled={locked}>
                {sel.hidden ? <EyeSlash size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                <span className={styles.toolName} aria-hidden="true">{sel.hidden ? 'Show' : 'Hide'}</span>
              </button>
            </div>
            {sharedParts}
            {props.sectionExtra?.(sel)}
            {selLock && (
              <p className={styles.note} role="note" data-section-lock>
                {selLock}
              </p>
            )}
            {sel.hidden && <p className={styles.note}>Hidden: visitors do not see this section.</p>}
            {locked && <p className={styles.note}>This is the page&rsquo;s own part. You can move it and add sections around it; it cannot be hidden or deleted.</p>}
            {selDef.group === 'shop' && <p className={styles.note}>Shows live shop information. Change the words and layout here; the pieces and menus come from the rest of the admin.</p>}

            {contentFields && (
              <section className={styles.group} aria-label="Content">
                <h3 className={styles.groupTitle}>Content</h3>
                {contentFields}
              </section>
            )}

            {layoutFields && (
              <section className={styles.group} aria-label="Layout">
                <h3 className={styles.groupTitle}>Layout</h3>
                {layoutFields}
              </section>
            )}

            {/* The advanced groups in one closed fold, open by itself when either has a value (nothing saved changes). */}
            {moreFields}

            {/* Delete sits at the very end of the panel, away from Close and the move buttons: it asks first, and Undo brings the section back. */}
            {!locked && (
              <div className={styles.deleteRow}>
                <button
                  type="button"
                  className={`${styles.secondary} ${styles.danger}`}
                  title="Delete section (you can Undo)"
                  onClick={deleteSelected}
                >
                  <Trash size={16} aria-hidden="true" /> Delete section
                </button>
              </div>
            )}
          </>
        )}
      </aside>

      {dialogs}
    </div>
  );
}
