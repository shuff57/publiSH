'use client';
import Choices from '@/components/admin-ui/Choices';


import GrammarButton from '@/components/admin-ui/GrammarButton';
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Article,
  BookOpen,
  CheckCircle,
  ClockCounterClockwise,
  Columns,
  Cube,
  CalendarBlank,
  ClipboardText,
  CursorClick,
  EnvelopeOpen,
  EnvelopeSimple,
  Files,
  FrameCorners,
  GearSix,
  Image as ImageIcon,
  ArrowsVertical,
  ArrowsSplit,
  LinkSimple,
  List,
  ListBullets,
  MapTrifold,
  Barn,
  Megaphone,
  Minus,
  Palette,
  PlayCircle,
  Plus,
  Question,
  Quotes,
  Sparkle,
  Star,
  Storefront,
  Tag,
  UsersThree,
  Handshake,
  Clock,
  SquaresFour,
  NotePencil,
  TextT,
  X,
  CaretRight,
  type Icon,
} from '@phosphor-icons/react';
import { EditorNavigation, GuideStep } from '@/components/admin-ui/EditorNavigation';
import { LOGO_HREF } from '@/lib/make-it-yours';
import Editor, { type EditorPanel, type EditorProps, type PanelContext } from '@/components/builder/Editor';
import editorStyles from '@/components/builder/Editor.module.css';
import { DEFAULT_THEME, PAIRINGS, SHAPES, themePalettes, sameLook, themeCss, validateTheme, type SiteTheme } from '@/lib/site-theme';
import type { EditableMenus, SiteMenus } from '@/lib/site-menus';
import type { ImageFieldProps } from '@/components/builder/Fields';
import { Picker } from '@/components/admin-ui/Tasks';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import SiteStyleControls, { paletteDescription, StyleSample } from '@/components/admin-ui/SiteStyleControls';
import CustomCssField from './CustomCssField';
import HtmlSnippetsField from './HtmlSnippetsField';
import MenusForm, { carryLogo } from '@/components/admin-ui/MenusForm';
import LogoPanel, { sameLogo } from '@/components/admin-ui/LogoPanel';
import NewPageForm from '@/components/admin-ui/NewPageForm';
import { slugFromTitle } from '@/lib/page-slugs';
import { useSiteMinute } from '@/components/builder/useSiteMinute';
import { useTap } from '@/components/builder/useTap';
import { pageWords } from '@/lib/builder/page-words';
import { searchTerms } from '@/lib/search-phrases';
import { REVIEW_SEARCH_TERMS_MAX, REVIEW_SEARCH_TERM_MAX, REVIEW_SEARCH_WORDS_MAX } from '@/lib/ai/review-types';
import { relinkDoc, sectionName } from '@/lib/builder/ops';
import { SECTION_DEFS } from './defs';
import ReviewAi, { type RenderReviewFindings } from './ReviewAi';
import ReviewFollowUp from './ReviewFollowUp';
import { useFollowUpProgress } from './useFollowUpProgress';
import { REVIEW_QUESTION_MAX, type FollowUpProgress } from '@/lib/ai/review-types';
import { applyReviewSuggestions, copyReviewTargets, photoReviewTargets, reviewFacts, reviewQuestionKey, type DraftSuggestion, type ReviewAnswers, type ReviewQuestion, type ReviewTarget } from './review-fixes';
import { importedPageReview, pageChecks, type BusinessForChecks } from './checks';
import { factChecks } from '@/lib/builder/facts';
import styles from './PageEditor.module.css';
import { fillPage, PHRASE_MAX, PHRASES_MAX, profileProgress, type SiteProfile } from '@/lib/site-profile';
import { validateDoc } from '@/lib/builder/validate';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { useSite } from '@/components/SiteProvider';
import TryPanel, { type TryDraft } from './TryPanel';
import type { TryOverview } from '@/lib/try-admin';
import { LOOKING_AT_B, previewChangeGoesTo, SHOWING_A_DRAFT_CHANGED, stillA } from '@/lib/try-tests';
import { logoIsOld, logoKey, noLogo, withLogo } from '@/lib/builder/logo';
import { moveListItem, setPath, updateSection } from '@/lib/builder/ops';
import type { PageCheck, PageDoc, PageLogo, Section } from '@/lib/builder/types';
import { resultPreview, resultTitle } from '@/lib/search-preview';
import { MAX_DESCRIPTION, MAX_SEARCH_TITLE, MAX_SHARE_TITLE } from '@/lib/page-settings';

/** Photos in the page editor use the shop's own uploader (phone camera, resizing, R2). */
function ImageField({ value, onChange, folder, onPick }: ImageFieldProps) {
  return <PhotoPicker value={value ? [value] : []} onChange={(urls) => onChange(urls[0] ?? '')} folder={folder} single onLibraryPick={onPick} describeAfter />;
}

const TILE_ICONS: Record<string, Icon> = {
  hero: FrameCorners,
  movableBoard: NotePencil,
  text: TextT,
  imageText: Article,
  features: Columns,
  gallery: SquaresFour,
  video: PlayCircle,
  quote: Quotes,
  faq: Question,
  reviews: Star,
  priceList: Tag,
  hours: Clock,
  classes: CalendarBlank,
  newsletter: EnvelopeOpen,
  'features:people': UsersThree,
  'features:logos': Handshake,
  cta: Megaphone,
  contact: EnvelopeSimple,
  buttons: CursorClick,
  linkList: LinkSimple,
  photo: ImageIcon,
  divider: Minus,
  map: MapTrifold,
  scene: Barn,
  spacer: ArrowsVertical,
  menuHero: Sparkle,
  menuCard: ListBullets,
  pieceGallery: Cube,
  products: Storefront,
  guestBook: BookOpen,
  pastMenus: ClockCounterClockwise,
};

function tileIcon(tile: string) {
  const I = TILE_ICONS[tile] ?? TILE_ICONS[tile.split(':')[0]] ?? Plus;
  return <I size={20} aria-hidden="true" />;
}

export interface PageEditorInfo {
  key: string;
  name: string;
  path: string;
  custom: boolean;
  description: string;
  /** Search description and share picture can be set (custom pages, and Home, Maker, Bespoke, Past menus). */
  shareable: boolean;
  shareImage: string;
  /** A custom page that is in the header menu. */
  inHeader: boolean;
  /** "Hide this page from search" (Page settings; migration 0100). */
  noindex: boolean;
  /** Its own search title; empty or left out: none (Page settings; migration 0114). */
  searchTitle?: string;
  /** Its own share title and share text; empty or left out: none (Page settings → Share title, Share text; migration 0117). */
  shareTitle?: string;
  shareDescription?: string;
  /** This site's address, for the search result preview in Page settings (lib/search-preview.ts). */
  origin: string;
  /** Where visitors find the site now (its own domain once one is in use), for the strip after Publish. Default: origin. */
  liveOrigin?: string;
  /** Home only: the Get started answers its business details fall back to, for Checks (checks.ts). */
  business?: BusinessForChecks;
  /**
   * The site's search phrases (Get started's, lib/site-profile.ts) and how many boxes to show (3, or 10 with SEO tracking,
   * lib/seo-phrase-boxes.ts), for Page settings: the way into them on a live site, whose menu has no Get started.
   * Missing on publiSH's own site, and when the answers couldn't be read (nothing to save over).
   */
  phrases?: { list: string[]; boxes: number };
}

export interface PageListItem {
  key: string;
  name: string;
  /** Where it lives and how it stands, e.g. "/maker, unpublished changes". */
  meta: string;
}

/** Every page of the site, for the Pages panel: the built-in ones by group, then the owner's own. */
export interface PageList {
  groups: { id: string; title: string; pages: PageListItem[] }[];
  own: PageListItem[];
}

type Props = Omit<
  EditorProps,
  'defs' | 'ImageField' | 'linkSuggestions' | 'pageName' | 'pagePath' | 'notLive' | 'onPublished' | 'lookCss' | 'describeLook' | 'panels' | 'moreItems' | 'onNavMove' | 'tileIcon' | 'contextRef' | 'checks'
> & {
  info: PageEditorInfo;
  ownPages: { href: string; label: string }[];
  /** The site's own pages in its words (links.ts siteLinks), offered in link fields. */
  siteLinks: { href: string; label: string }[];
  pageList: PageList;
  /** The site style visitors see now (the Style panel starts from it). */
  siteTheme: SiteTheme;
  menus: SiteMenus & { revision?: string };
  /** Pages a menu link can point to. */
  menuPages: { href: string; label: string }[];
  /** The client's Get started answers (lib/site-profile.ts), when they gave any. */
  answers?: SiteProfile | null;
  starterForAnswers?: boolean;
  followUpProgress?: FollowUpProgress;
  /** Old addresses that send visitors to a page now (lib/redirects.ts movedLinks), for Checks. */
  movedLinks?: { from: string; to: string }[];
  /** Signed in as the publiSH owner (lib/auth/guards.ts isPlatformOwnerSession): Style shows HTML snippets. */
  platformOwner?: boolean;
};

/** The phrase boxes Page settings shows: always `boxes` of them, the saved phrases first. */
export const phraseSlots = (p: { list: string[]; boxes: number } | undefined) => (p ? Array.from({ length: p.boxes }, (_, i) => p.list[i] ?? '') : []);

/**
 * Whether the boxes say something other than what is saved: compared as the server cleans them (trimmed, empty ones
 * dropped). Phrases saved beyond the boxes aren't in them, and are kept either way.
 */
export function phrasesChanged(saved: { list: string[]; boxes: number }, typed: string[]): boolean {
  const clean = (l: string[]) => l.map((x) => x.trim()).filter(Boolean);
  return JSON.stringify(clean(typed)) !== JSON.stringify(clean(saved.list.slice(0, saved.boxes)));
}

/**
 * After a save: a warning when the server took fewer boxes than were shown (SEO tracking turned off meanwhile, or
 * publiSH not answering) and more phrases were typed than it took; else null, and the dialog closes.
 */
export function phrasesSaveNote(typed: string[], shown: number, used: number): string | null {
  const filled = typed.filter((x) => x.trim()).length;
  if (used >= shown || filled <= used) return null;
  return `Page settings saved, but only ${used} search phrases could be saved right now. The others were left out.`;
}

/** The editor's info with new phrases, and Home's Checks given the shown ones (as the server does, lib/seo-phrase-boxes.ts shownPhrases). */
export function withPhrases(i: PageEditorInfo, phrases: { list: string[]; boxes: number }): PageEditorInfo {
  return { ...i, phrases, ...(i.business?.search ? { business: { ...i.business, search: { ...i.business.search, phrases: phrases.list.slice(0, phrases.boxes) } } } : {}) };
}

/** A page's settings: the search description and share picture, the site's search phrases, and for a custom page its
 *  name and address, plus Unpublish and Delete. Opened from the Pages panel or the More menu. */
function PageSettings({
  info,
  open,
  onClose,
  onSaved,
  published,
  targets,
  suggest,
}: {
  /** Ask AI is on (plan, key, credits): the search description gets a Suggest button (lib/ai/search-description.ts). */
  suggest: boolean;
  info: PageEditorInfo;
  open: boolean;
  onClose: () => void;
  onSaved: (i: PageEditorInfo) => void;
  published: boolean;
  /** Where visitors to the page's address can be sent when it is deleted or unpublished. */
  targets: { href: string; label: string }[];
}) {
  const router = useRouter();
  const startPath = useRef(info.path);
  /** Delete or Unpublish asked for: the dialog shows where its visitors go before it is done. */
  const [confirming, setConfirming] = useState<null | 'delete' | 'unpublish'>(null);
  const [sendTo, setSendTo] = useState('');
  /** Each Delete or Unpublish starts from "Page not found": a place picked for an earlier, cancelled one is not kept. */
  const ask = (c: 'delete' | 'unpublish') => {
    setSendTo('');
    setConfirming(c);
  };
  const sendRef = useRef<HTMLDivElement>(null);
  // The question sits under the whole form: bring it into view and start on the choice.
  useEffect(() => {
    if (!confirming) return;
    sendRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    sendRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [confirming]);
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(info.name);
  const [slug, setSlug] = useState(info.path.slice(1));
  const [description, setDescription] = useState(info.description);
  const [shareImage, setShareImage] = useState(info.shareImage);
  const [inHeader, setInHeader] = useState(info.inHeader);
  const [noindex, setNoindex] = useState(info.noindex);
  const [searchTitle, setSearchTitle] = useState(info.searchTitle ?? '');
  const [shareTitle, setShareTitle] = useState(info.shareTitle ?? '');
  const [shareDescription, setShareDescription] = useState(info.shareDescription ?? '');
  // Always `boxes` boxes; the server drops the empty ones and keeps any saved beyond them (lib/seo-phrase-boxes.ts).
  const [phrases, setPhrases] = useState(() => phraseSlots(info.phrases));
  const siteName = useSite().name;
  // From what is typed now, not what was saved.
  const result = resultPreview({ pageTitle: title, siteName, home: info.key === 'home', origin: info.origin, path: info.custom ? `/${slug.trim().replace(/^\/+/, '')}` : info.path, description, searchTitle });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestNote, setSuggestNote] = useState('');

  /** Puts a draft in the box. Nothing is saved: the owner edits it and presses Save. */
  async function suggestDescription() {
    setSuggesting(true);
    setSuggestNote('');
    setError('');
    try {
      const res = await fetch('/api/admin/ai/description', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: info.key, title, current: description }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { description: string; credits: { left: number; limit: number } } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'Ask AI failed. Try again.');
      setDescription(json.data.description);
      setSuggestNote(`A suggestion from the page’s published words. Change anything, then Save. ${json.data.credits.left} of ${json.data.credits.limit} AI credits left this month.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ask AI failed. Try again.');
    } finally {
      setSuggesting(false);
    }
  }
  const api = `/api/admin/pages/${info.key}/settings`;

  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
  }, [open]);

  async function call(method: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(api, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { title: string; path: string; description: string; shareImage: string; noindex: boolean; searchTitle?: string; shareTitle?: string; shareDescription?: string } };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
      return json.data;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    // The search title and share text are sent only when changed, so a site before migration 0114 or 0117 still saves
    // everything else.
    const st = {
      ...(searchTitle !== (info.searchTitle ?? '') ? { searchTitle } : {}),
      ...(shareTitle !== (info.shareTitle ?? '') ? { shareTitle } : {}),
      ...(shareDescription !== (info.shareDescription ?? '') ? { shareDescription } : {}),
    };
    const d = await call('PATCH', info.custom ? { title, slug, description, shareImage, noindex, ...st, ...(inHeader !== info.inHeader ? { inHeader } : {}) } : { description, shareImage, noindex, ...st });
    if (!d) return;
    const saved = { ...info, name: d.title, path: info.custom ? d.path : info.path, description: d.description, shareImage: d.shareImage, noindex: d.noindex, searchTitle: d.searchTitle ?? info.searchTitle, shareTitle: d.shareTitle ?? info.shareTitle, shareDescription: d.shareDescription ?? info.shareDescription, inHeader };
    // The search phrases are the whole site's (Get started's): saved on their own, only when changed here. The page's own
    // settings are saved first; when the phrases then aren't, the dialog stays open and says why.
    if (info.phrases && phrasesChanged(info.phrases, phrases)) {
      const r = await savePhrases(phrases, info.phrases.list);
      if (r.phrases) {
        // Saved, or changed elsewhere meanwhile (409): the boxes show what is stored now.
        const next = { list: r.phrases, boxes: r.boxes ?? info.phrases.boxes };
        setPhrases(phraseSlots(next));
        onSaved(withPhrases(saved, next));
      } else onSaved(saved);
      const note = r.ok ? phrasesSaveNote(phrases, info.phrases.boxes, r.boxes ?? info.phrases.boxes) : `Page settings saved. ${r.error}`;
      if (note) {
        setError(note);
        return;
      }
    } else onSaved(saved);
    ref.current?.close();
  }

  /**
   * Saves the typed phrases (app/api/admin/profile/phrases), with the ones the dialog started from. `phrases`: as stored
   * now (also on a 409, when they were changed elsewhere); `boxes`: how many the server took.
   */
  async function savePhrases(typed: string[], seen: string[]): Promise<{ ok: boolean; phrases?: string[]; boxes?: number; error: string }> {
    const failed = 'The search phrases couldn’t be saved just now. Press Save to try again.';
    setBusy(true);
    try {
      const res = await fetch('/api/admin/profile/phrases', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phrases: typed, seen }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { phrases: string[]; boxes?: number } };
      if (res.ok && json.success && json.data) return { ok: true, phrases: json.data.phrases, boxes: json.data.boxes, error: '' };
      if (res.status === 409 && json.data) return { ok: false, phrases: json.data.phrases, error: json.error || failed };
      return { ok: false, error: json.error || failed };
    } catch {
      return { ok: false, error: failed };
    } finally {
      setBusy(false);
    }
  }

  async function unpublish() {
    if (!(await call('POST', { action: 'unpublish', sendTo }))) return;
    setConfirming(null);
    ref.current?.close();
    router.refresh();
  }

  async function remove() {
    // A page never on the site has no visitors to send anywhere: a plain question is enough.
    if (!published && !window.confirm(`Delete “${info.name}” and its history? This cannot be undone.`)) return;
    if ((await call('DELETE', published ? { sendTo } : undefined)) === undefined) return;
    ref.current?.close();
    // Its draft is gone with it: nothing to save first.
    router.push('/admin/pages');
    router.refresh();
  }

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="ps-title"
      onClose={() => {
        setConfirming(null);
        onClose();
      }}
    >
      <form onSubmit={save} className={styles.form} noValidate>
        <div className={styles.head}>
          <h2 id="ps-title" className={styles.title}>Page settings</h2>
          <button type="button" className={styles.close} onClick={() => ref.current?.close()} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {info.custom && (
          <>
            <div className={styles.field}>
              <label htmlFor="ps-name" className={styles.label}>Name</label>
              <input id="ps-name" className={styles.input} value={title} maxLength={60} autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
              <p className={styles.help}>Shown in the browser tab, and as the menu words when you add it to a menu.</p>
            </div>
            <div className={styles.field}>
              <label htmlFor="ps-slug" className={styles.label}>Address</label>
              <div className={styles.slug}>
                <span aria-hidden="true">/</span>
                <input id="ps-slug" className={styles.input} value={slug} maxLength={60} autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={(e) => setSlug(e.target.value)} />
                <button type="button" className={styles.link} onClick={() => setSlug(slugFromTitle(title))}>From the name</button>
              </div>
              <p className={styles.help}>
                Use lowercase letters, numbers and dashes. Visitors using the old address will reach the new one.
              </p>
            </div>
            <label className={styles.check}>
              <input type="checkbox" checked={inHeader} disabled={!published && !inHeader} onChange={(e) => setInHeader(e.target.checked)} />
              <span>Show in the header menu</span>
            </label>
            <p className={styles.help}>
              {published || inHeader
                ? 'Adds the page at the end of the header menu, with its name. Change the order in Website links, or by dragging the menu on the page.'
                : 'Publish the page first; then it can go in the header menu.'}
            </p>
          </>
        )}
        <details className={styles.searchDetails} open={!info.custom}>
          <summary>Search and sharing</summary>
        <div className={styles.field}>
          <label htmlFor="ps-stitle" className={styles.label}>Search title <span className={styles.optional}>optional</span></label>
          <input
            id="ps-stitle"
            className={styles.input}
            value={searchTitle}
            maxLength={MAX_SEARCH_TITLE}
            placeholder={resultTitle(title, siteName, info.key === 'home')}
            onChange={(e) => setSearchTitle(e.target.value)}
            aria-describedby="ps-stitle-help"
          />
          <p id="ps-stitle-help" className={styles.help}>
            The page&rsquo;s whole title in search results, the browser tab and shares (unless it has a share title). Empty: &ldquo;{resultTitle(title, siteName, info.key === 'home')}&rdquo;.
          </p>
        </div>
        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label htmlFor="ps-desc" className={styles.label}>Search description <span className={styles.optional}>optional</span></label>
            {suggest && (
              <button type="button" className={styles.link} onClick={suggestDescription} disabled={suggesting || busy} aria-describedby="ps-suggest-note">
                <Sparkle size={14} aria-hidden="true" /> {suggesting ? 'Writing…' : 'Suggest'}
              </button>
            )}
          </div>
          <textarea id="ps-desc" className={styles.input} rows={3} value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
          <p className={styles.help}>One or two sentences search engines may show under the page name, also shown when the page is shared (unless it has share text).</p>
          <GrammarButton field="search" value={description} available={suggest} disabled={busy || suggesting} onChange={setDescription} />
          {suggest && (
            <p id="ps-suggest-note" className={styles.help} role="status">
              {suggestNote}
            </p>
          )}
        </div>
        <div className={styles.field} role="group" aria-labelledby="ps-result">
          <span id="ps-result" className={styles.label}>
            In search results <span className={styles.optional}>roughly; Google may change it</span>
          </span>
          <div className={styles.result} data-hidden={noindex || undefined}>
            <span className={styles.resultAddress}>{result.address}</span>
            <span className={styles.resultTitle}>{result.title}</span>
            {result.description ? (
              <p className={styles.resultText}>{result.description}</p>
            ) : (
              <p className={styles.resultText} data-none="">No search description, so Google picks some words from the page itself.</p>
            )}
          </div>
          {noindex && <p className={styles.help}>Hidden from search: this page won&rsquo;t show in results once search engines next visit it.</p>}
        </div>
        <label className={styles.check}>
          <input type="checkbox" checked={noindex} onChange={(e) => setNoindex(e.target.checked)} />
          <span>Hide this page from search</span>
        </label>
        <p className={styles.help}>
          {info.key === 'home'
            ? 'Your Home page is how most people find your site. Hiding it can keep the whole site out of search results.'
            : 'The page stays on your site for anyone with the link, but search engines are asked not to list it, and it leaves your sitemap.'}
        </p>
        {info.phrases && (
          <div className={styles.field} role="group" aria-labelledby="ps-phrases" aria-describedby="ps-phrases-help">
            <span id="ps-phrases" className={styles.label}>
              Search phrases <span className={styles.optional}>for your whole site</span>
            </span>
            {phrases.map((v, i) => (
              <input
                key={i}
                className={styles.input}
                maxLength={PHRASE_MAX}
                autoComplete="off"
                aria-label={`Search phrase ${i + 1}`}
                placeholder={i === 0 ? 'soy candles Chico' : i === 1 ? 'hand poured candles' : ''}
                value={v}
                onChange={(e) => setPhrases(phrases.map((x, j) => (j === i ? e.target.value : x)))}
              />
            ))}
            <p id="ps-phrases-help" className={styles.help}>
              {info.phrases.boxes > PHRASES_MAX
                ? `What a customer would type to find you, up to ${info.phrases.boxes}. Each month we check where your site ranks on Google for them, in your monthly report.`
                : 'What a customer would type to find you: two or three, the way people really search.'}{' '}
              Checks on your Home page tell you when its heading and search description use none of them. The same phrases as in Get started.
            </p>
          </div>
        )}
        <div className={styles.field}>
          <label htmlFor="ps-sharetitle" className={styles.label}>Share title <span className={styles.optional}>optional</span></label>
          <input
            id="ps-sharetitle"
            className={styles.input}
            value={shareTitle}
            maxLength={MAX_SHARE_TITLE}
            placeholder={resultTitle(title, siteName, info.key === 'home', searchTitle)}
            onChange={(e) => setShareTitle(e.target.value)}
            aria-describedby="ps-sharetitle-help"
          />
          <p id="ps-sharetitle-help" className={styles.help}>
            The title shown when a link to this page is sent in a message or posted online. Empty: the search title.
          </p>
        </div>
        <div className={styles.field}>
          <label htmlFor="ps-sharedesc" className={styles.label}>Share text <span className={styles.optional}>optional</span></label>
          <textarea
            id="ps-sharedesc"
            className={styles.input}
            rows={2}
            value={shareDescription}
            maxLength={MAX_DESCRIPTION}
            placeholder={description}
            onChange={(e) => setShareDescription(e.target.value)}
            aria-describedby="ps-sharedesc-help"
          />
          <p id="ps-sharedesc-help" className={styles.help}>The words shown under that title. Empty: the search description.</p>
          {suggest && <GrammarButton field="share" value={shareDescription} available disabled={busy} onChange={setShareDescription} />}
        </div>
        <div className={styles.field}>
          <span className={styles.label}>Share picture <span className={styles.optional}>optional</span></span>
          <ImageField value={shareImage} onChange={setShareImage} folder="page-share" />
          <p className={styles.help}>Shown when a link to this page is sent in a message or posted online. Without one, the page&rsquo;s first photo is used.</p>
        </div>
        </details>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {confirming ? (
          <div className={styles.field} role="group" aria-labelledby="ps-gone">
            <p id="ps-gone" className={styles.label}>
              {confirming === 'delete' ? `Delete “${info.name}” and its history?` : `Take “${info.name}” off the site?`}
            </p>
            <p className={styles.help}>
              {confirming === 'delete' ? 'This cannot be undone. ' : 'It is kept here as a draft. '}
              Its links are taken out of the menus.
            </p>
            <div id="ps-sendto" ref={sendRef}>
              <Picker label={'Visitors who come to ' + info.path} value={sendTo} onChange={setSendTo}
                options={[{value: '', label: 'See “Page not found”'}, ...targets
                  .filter(t => t.href !== info.path && t.href !== startPath.current)
                  .map(t => ({value: t.href, label: 'Go to ' + t.label}))]} />
            </div>
            <p className={styles.help}>
              “Page not found” tells search engines the page is gone. Sending visitors on suits a page that has a replacement.
              {confirming === 'unpublish' ? ' Publishing the page again brings its address back.' : ''}
            </p>
            <div className={styles.actions}>
              <button type="button" className={confirming === 'delete' ? styles.danger : styles.secondary} onClick={confirming === 'delete' ? remove : unpublish} disabled={busy}>
                {confirming === 'delete' ? 'Delete page' : 'Unpublish'}
              </button>
              <button type="button" className={styles.secondary} onClick={() => setConfirming(null)} disabled={busy}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={busy}>Save</button>
            {info.custom && published && <button type="button" className={styles.secondary} onClick={() => ask('unpublish')} disabled={busy}>Unpublish</button>}
            {info.custom && (
              <button type="button" className={styles.danger} onClick={() => (published ? ask('delete') : remove())} disabled={busy}>
                Delete page
              </button>
            )}
          </div>
        )}
      </form>
    </dialog>
  );
}

/** A template's look (already checked by the server) as the preview's CSS. */
function lookCss(look: Record<string, unknown>): string {
  const v = validateTheme(look);
  return v.ok ? themeCss(v.value) : '';
}

const sameTheme = sameLook;

/** Whole looks to pick from: colors, letters and buttons that go together. */
const guidedStyles: SiteTheme[] = [
  { palette: 'ivory', fonts: 'classic', buttons: 'pill', accent: null },
  { palette: 'slate', fonts: 'modern', buttons: 'soft', accent: null },
  { palette: 'sage', fonts: 'editorial', buttons: 'soft', accent: null },
  { palette: 'blush', fonts: 'classic', buttons: 'pill', accent: null },
  { palette: 'cobalt', fonts: 'modern', buttons: 'soft', accent: null },
  { palette: 'citrus', fonts: 'bold', buttons: 'soft', accent: null },
  { palette: 'forest', fonts: 'editorial', buttons: 'soft', accent: null },
  { palette: 'ink', fonts: 'classic', buttons: 'square', accent: null },
  { palette: 'midnight', fonts: 'modern', buttons: 'pill', accent: null },
];

function describeLook(look: Record<string, unknown>) {
  const checked = validateTheme(look);
  if (!checked.ok) return 'Site style';
  return styleSummary(checked.value);
}

function styleSummary(theme: SiteTheme) {
  const [colors] = themePalettes(theme);
  const preset = guidedStyles.some(style => sameTheme(style, theme));
  const font = theme.fontFiles ? 'Custom' : PAIRINGS.find(item => item.id === theme.fonts)?.name;
  const shape = theme.radius != null ? theme.radius + 'px' : SHAPES.find(item => item.id === theme.buttons)?.name;
  const palette = colors.name + (preset ? ' preset' : ' colors') + (theme.accent ? ' with custom accent' : '');
  return [palette, (font ?? 'Default') + ' fonts', (shape ?? 'Default') + (theme.buttonStyle === 'offset' ? ' offset' : '') + ' buttons'].join(' · ');
}

/** The menus as saved now (they change outside this page: on the preview, or in Page settings). */
async function fetchMenus(): Promise<EditableMenus | null> {
  const res = await fetch('/api/admin/site-menus').catch(() => null);
  const json = (await res?.json().catch(() => null)) as { success?: boolean; data?: EditableMenus } | null;
  return json?.success && json.data ? json.data : null;
}

/** Pages panel: every page of the site, one click from the one being edited. */
function PagesPanel({ list, current, ctx, onSettings }: { list: PageList; current: string; ctx: PanelContext; onSettings?: () => void }) {
  const pages = [...list.own, ...list.groups.flatMap(g => g.pages)];
  const row = (p: PageListItem) => (
    <li key={p.key}>
      <a
        href={`/admin/pages/${p.key}?panel=pages`}
        className={styles.pageRow}
        aria-current={p.key === current ? 'page' : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          if (p.key !== current) ctx.go(`/admin/pages/${p.key}?panel=pages`);
        }}
      >
        <span className={styles.pageName}>{p.name}</span>
        <span className={styles.pageMeta}>{p.key === current ? 'Open now' : p.meta}</span>
      </a>
    </li>
  );
  return (
    <>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Pages</h2>
        {onSettings && (
          <button type="button" className={styles.settingsBtn} onClick={onSettings} aria-haspopup="dialog">
            <GearSix size={16} aria-hidden="true" /> Page settings
          </button>
        )}
      </div>
      <p className={styles.panelHelp}>Your changes are saved before another page opens.</p>
      <Choices as="ul" noun="pages" className={styles.pageRows} labels={pages.map(p => p.name)}>
        {pages.map(row)}
      </Choices>
      <section className={styles.pageGroup}>
        <NewPageForm go={ctx.go} />
      </section>
    </>
  );
}

/** Style panel: the site style, kept in this page's draft until Publish (as a template's look is). */
/** Your answers: puts the client's Get started answers into the open page's draft (Undo takes it back). */
function AnswersPanel({ ctx, answers, starter, ai, locked, followUp }: {
  ctx: PanelContext; answers: SiteProfile; starter?: PageDoc; ai?: boolean; locked?: string;
  followUp: ReturnType<typeof useFollowUpProgress>;
}) {
  const { answered, total } = profileProgress(answers);
  // What the last press did, kept here: the top bar's note is soon replaced by "Draft saved".
  const [note, setNote] = useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);
  const [reviewedHere, setReviewedHere] = useState<ReadonlySet<string>>(new Set());
  const followUpAnswers: ReviewAnswers = Object.fromEntries(
    Object.entries(followUp.progress).flatMap(([key, fields]) => fields.answer ? [[key, fields.answer]] : []),
  );
  function recordQuestions(next: ReviewQuestion[], reviewed: ReviewTarget[]) {
    const open = new Map(next.map(({ target, text }) => [reviewQuestionKey(target), text.slice(0, REVIEW_QUESTION_MAX)]));
    followUp.update([...open].map(([key, question]) => ({ key, question })));
    setReviewedHere((previous) => {
      const resolved = new Set(previous);
      for (const target of reviewed) {
        if (target.kind !== 'copy') continue;
        const key = reviewQuestionKey(target);
        if (open.has(key)) resolved.delete(key);
        else resolved.add(key);
      }
      return resolved;
    });
  }
  const reviewHeadingId = useId();
  const review = importedPageReview(ctx.doc, starter).map((item) => {
    const section = ctx.doc.sections.find((s) => s.id === item.id);
    const editable = ai && section && section.id !== locked;
    return {
      ...item,
      needsFix: item.copy || item.photos.some((check) => check.level === 'fix'),
      copyTargets: editable ? copyReviewTargets(section, starter?.sections.find((s) => s.id === item.id)) : [],
      photoTargets: editable ? photoReviewTargets(section) : [],
    };
  }).map((item) => ({
    ...item,
    questions: item.copyTargets.flatMap((target) => {
      const key = reviewQuestionKey(target);
      const text = followUp.progress[key]?.question;
      return text && !reviewedHere.has(key) ? [{ target, text }] : [];
    }),
  }));
  const hasFixes = review.some((item) => item.needsFix);
  const fixTargets = review.flatMap<ReviewTarget>((item) => {
    const manualCopy: ReviewTarget[] = item.copy && !item.copyTargets.length
      ? [{ kind: 'guide', label: item.name, finding: `Replace the remaining starter wording in “${item.name}” using the business’s own details.`, findingId: `copy:${item.id}` }]
      : [];
    const manualPhotos = item.photos.filter((check) => !item.photoTargets.some((target) => target.checkId === check.id));
    return [
      ...item.copyTargets.map((target) => ({ ...target, findingId: `copy:${item.id}` })),
      ...item.photoTargets.map((target) => ({ ...target, findingId: target.checkId })),
      ...manualCopy,
      ...manualPhotos.map((check): ReviewTarget => ({ kind: 'guide', label: item.name, finding: check.text, findingId: check.id })),
    ];
  });
  const facts = reviewFacts(answers);
  function apply(suggestions: DraftSuggestion[]) {
    const result = applyReviewSuggestions(ctx.doc, suggestions, locked);
    if (result.count) ctx.commit(result.doc);
    setNote({
      tone: result.count ? 'ok' : 'info',
      text: result.count
        ? `Applied ${result.count === 1 ? 'one suggestion' : `${result.count} suggestions`} to the draft.`
        : 'These fields have changed. Ask AI to review the latest draft.',
    });
  }
  function fill() {
    const r = fillPage(ctx.doc, answers, SECTION_DEFS);
    if (!r.filled.length && !r.added.length) {
      setNote({ tone: 'info', text: 'This page already has your answers.' });
      return;
    }
    const v = validateDoc(r.doc, SECTION_DEFS, { strict: false, isImageUrl: (u) => IMAGE_URL.test(u) });
    if (!v.ok) {
      setNote({ tone: 'error', text: `Could not fill this page: ${v.error}` });
      return;
    }
    // The check above is about the page's parts: new colors or a new logo waiting in the draft stay.
    ctx.commit(withLogo({ ...v.value, ...(ctx.doc.look ? { look: ctx.doc.look } : {}) }, ctx.doc));
    const parts = [r.filled.length ? `Filled ${r.filled.join(', ')}.` : '', r.added.length ? `Added ${r.added.join(', ')}.` : ''].filter(Boolean).join(' ');
    setNote({ tone: 'ok', text: parts });
  }
  const renderFindings: RenderReviewFindings = (suggestionFor) => (
    <>
      <ul className={editorStyles.checks}>
        {review.map((item) => {
          const copySuggestion = suggestionFor(`copy:${item.id}`);
          return (
            <li key={item.id} data-level={item.needsFix ? 'fix' : 'tip'}>
              <h4>{item.name}</h4>
              {item.copy && (
                <p className={editorStyles.checkText}>
                  <span className={styles.reviewBadge} data-review-level="fix">Fix</span> Replace the starter wording with your own.
                </p>
              )}
              {copySuggestion}
              {item.questions.length > 0 && (
                <div className={styles.reviewDetails}>
                  <p className={editorStyles.checkText}><strong>Needs your input</strong></p>
                  <ul>
                    {item.questions.map(({ target, text }) => <li key={target.path}>{text}</li>)}
                  </ul>
                </div>
              )}
              {!copySuggestion && item.copyTargets.length > 0 && (
                <ReviewAi label="Rewrite starter wording with AI" targets={item.copyTargets} facts={facts} answers={followUpAnswers} onApply={apply} onReview={recordQuestions} />
              )}
              {item.photos.map((check) => {
                const photoSuggestion = suggestionFor(check.id);
                const photos = item.photoTargets.filter((target) => target.checkId === check.id);
                return (
                  <div key={check.id} className={styles.reviewFinding}>
                    <p className={editorStyles.checkText}>
                      <span className={styles.reviewBadge} data-review-level={check.level}>
                        {check.level === 'fix' ? 'Fix' : 'Optional'}
                      </span> {check.text}
                    </p>
                    {photoSuggestion || (photos.length > 0 && (
                      <ReviewAi label="Describe these photos with AI" targets={photos} onApply={apply} />
                    ))}
                  </div>
                );
              })}
              <button type="button" className={editorStyles.secondary} onClick={() => ctx.openSection(item.id)}>
                Edit {item.name}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
  return (
    <div className={styles.answers}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Your answers</h2>
      </div>
      <p className={styles.panelHelp}>
        {answered} of {total} Get started questions answered{answers.name ? ` for ${answers.name}` : ''}.
      </p>
      <p className={styles.panelHelp}>
        Fill this page puts them in: the name and line at the top, your story, prices, opening hours and address, photos, reviews and
        questions. Sections that are missing are added. Only answered parts change, and Undo takes it all back.
      </p>
      <button type="button" className="btn" onClick={fill}>
        Fill this page
      </button>
      {note && (
        <p className={styles.panelHelp} data-tone={note.tone} role="status">
          {note.text}
        </p>
      )}
      {review.length > 0 && (
        <section className={styles.answerReview} aria-labelledby={reviewHeadingId}>
          <h3 id={reviewHeadingId}>{hasFixes ? 'Fix before publishing' : 'Optional review'}</h3>
          {ai && fixTargets.length > 0 ? (
            <ReviewAi
              label="Fix what AI can"
              targets={fixTargets}
              facts={facts}
              answers={followUpAnswers}
              onApply={apply}
              onReview={recordQuestions}
              renderFindings={renderFindings}
              renderFollowUp={(submit, busy) => (
                <ReviewFollowUp
                  groups={review.filter((item) => item.questions.length > 0)}
                  answers={followUpAnswers}
                  busy={busy}
                  status={followUp.status}
                  onChange={(key, answer) => followUp.update([{ key, answer }])}
                  save={followUp.flush}
                  onSubmit={(answered) => submit(followUpAnswers, answered)}
                />
              )}
            />
          ) : renderFindings(() => null)}
        </section>
      )}
      <p className={styles.panelHelp}>
        <button type="button" className={styles.linkBtn} onClick={() => ctx.go('/admin/get-started?setup=1')}>
          Change the answers
        </button>
      </p>
    </div>
  );
}

function StylePanel({ ctx, siteTheme, platformOwner, simple, offline }: { ctx: PanelContext; siteTheme: SiteTheme; platformOwner?: boolean; simple?: boolean; offline?: boolean }) {
  const draftLook = ctx.doc.look ? validateTheme(ctx.doc.look) : null;
  const value = draftLook?.ok ? draftLook.value : siteTheme;
  const setLook = (t: SiteTheme) => {
    if (sameTheme(t, siteTheme)) {
      const { look: _dropped, ...rest } = ctx.doc;
      void _dropped;
      ctx.commit(rest, 'look');
    } else {
      ctx.commit({ ...ctx.doc, look: { ...t } }, 'look');
    }
  };
  const say = useTap();
  // The first steps ask for colors here, and that is when a logo comes to mind too.
  const guideStep = useContext(GuideStep), guideNavigation = useContext(EditorNavigation);
  if (simple) {
    const looks = [siteTheme, ...guidedStyles];
    const example = ctx.doc.sections.find(s => !s.hidden && typeof s.content.title === 'string' && s.content.title.trim());
    // A published preset is already the current style. Only offer distinct looks.
    const choices = looks.filter((theme, i) => !i || theme.palette !== siteTheme.palette);
    const look = (theme: SiteTheme) => {
      const [colors] = themePalettes(theme);
      const selected = sameTheme(theme, value);
      return <button key={choices.indexOf(theme)} className={styles.lookChoice} aria-pressed={selected} onClick={() => setLook(theme)}>
        <StyleSample theme={theme} />
        {selected && <CheckCircle className={styles.lookTick} size={24} weight="fill" aria-hidden="true" />}
        <strong>{choices.indexOf(theme) ? colors.name : selected ? 'Your look now' : 'The look you had'}<small>{paletteDescription(colors)}</small></strong>
      </button>;
    };
    // Two short lists are easier to choose from than one of nine: a light page or a dark one is the first thing people know.
    // Theirs comes first.
    const groups = (themePalettes(siteTheme)[0].scheme === 'dark' ? ['dark', 'light'] : ['light', 'dark']).map((scheme) => ({ scheme, looks: choices.filter((theme) => themePalettes(theme)[0].scheme === scheme) })).filter((g) => g.looks.length);
    return <>
      <h2 className={styles.panelTitle}>Site style</h2>
      <p>{say('Tap a look to try it on your page.')} <span className={styles.lookMore}>When you publish, every page gets it.</span></p>
      {guideStep && guideNavigation && <button type="button" className={styles.haveLogo} onClick={() => {
        void guideNavigation.current?.(LOGO_HREF);
        // This button goes away with its panel: the keyboard goes to the one that is lit now.
        requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-rail="logo"]')?.focus()));
      }}>
        <ImageIcon size={22} aria-hidden="true" /> <span>Have a logo? <b>Add it here</b></span> <CaretRight size={18} aria-hidden="true" />
      </button>}
      <div className={styles.styleExample}>
        <StyleSample theme={value} heading={example ? sectionName(example, SECTION_DEFS) : 'Welcome'} />
      </div>
      <div className={styles.lookGroups} role="group" aria-label="Looks">
        {groups.map((g) => <div key={g.scheme} className={styles.lookGroup}>
          <h3 className={styles.lookGroupTitle}>{g.scheme === 'light' ? 'Light' : 'Dark'}</h3>
          <div className={styles.lookChoices}>{g.looks.map(look)}</div>
        </div>)}
      </div>
    </>;
  }
  return (
    <>
      <div className={styles.styleHead}>
        <h2 className={styles.panelTitle}>Site style</h2>
      </div>
      <p className={styles.panelHelp}>{offline ? 'Try a style in draft. Apply to all pages when ready. Your site stays offline.' : 'Try a style in draft. Publishing this style changes every page.'}</p>
      {ctx.doc.look && (
        <div className={styles.changed} role="note">
          <p>This draft changes the site style.</p>
          <button type="button" className={styles.link} onClick={() => setLook(siteTheme)}>Keep the current style</button>
        </div>
      )}
      <SiteStyleControls value={value} onChange={setLook} />
      <details className={styles.styleOptions}>
        <summary>Advanced style options</summary>
        <button
          type="button"
          className={styles.secondary}
          disabled={sameTheme(value, DEFAULT_THEME)}
          onClick={() => {
            setLook(DEFAULT_THEME);
            ctx.say('info', 'The original style is in your draft. Review it or choose Undo.');
          }}
        >
          Original look
        </button>
      </details>
      {/* Custom CSS (and the platform owner's HTML snippets) are for people who write code: one closed fold at the end. */}
      <details className={styles.advanced} data-style-advanced="">
        <summary>Advanced</summary>
        <CustomCssField />
        {platformOwner && <HtmlSnippetsField />}
      </details>
    </>
  );
}

/** 4U3D's page editor: the builder's Editor with this site's sections, uploader, pages, style and menus. */
export default function PageEditor({ info: start, ownPages, siteLinks, pageList, siteTheme: startTheme, menus: startMenus, menuPages, answers, starterForAnswers, followUpProgress = {}, movedLinks, platformOwner, ...props }: Props) {
  const [info, setInfo] = useState(start);
  const followUp = useFollowUpProgress(`${props.api}/follow-up`, followUpProgress);
  const [published, setPublished] = useState(!!props.initial.published);
  const [settingsOpen, setSettingsOpen] = useState(props.initialPanel === 'settings');
  const previousPanel = useRef(props.initialPanel);
  useEffect(() => {
    if (previousPanel.current === props.initialPanel) return;
    previousPanel.current = props.initialPanel;
    setSettingsOpen(props.initialPanel === 'settings');
  }, [props.initialPanel]);
  const hasClasses = !!useSite().classes;
  // The live site style: a published look becomes it.
  const [siteTheme, setSiteTheme] = useState(startTheme);
  const [menus, setMenus] = useState(startMenus);
  // Bumped when the menus change outside the Menus panel, so its form starts again from them.
  const [menusVersion, setMenusVersion] = useState(0);
  /** The logo visitors see now. A new one waits in the page's draft (PageDoc.logo) until Publish. */
  const siteLogo = menus.headerInfo?.logo ?? null;
  const siteLogoRef = useRef(siteLogo);
  useEffect(() => { siteLogoRef.current = siteLogo; });
  // A logo picked here before the one on the site was changed from another page or tab is the older choice.
  const [initial] = useState(() => {
    const { draft } = props.initial;
    return draft && (logoIsOld(draft, siteLogo) || (draft.logo !== undefined && sameLogo(draft.logo, siteLogo))) ? { ...props.initial, draft: noLogo(draft) } : props.initial;
  });
  /** From the draft and the site as they are at that moment: a picture takes a while to come in, and meanwhile words may have been typed, or an earlier logo published. */
  function setDraftLogo(logo: PageLogo | null) {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const rest = noLogo(ctx.doc);
    const live = siteLogoRef.current;
    ctx.commit(sameLogo(logo, live) ? rest : { ...rest, logo, logoFrom: logoKey(live) }, 'logo');
  }
  const ctxRef = useRef<PanelContext | null>(null);
  /** The minute on the site's clock, for Checks on sections shown between dates. */
  const now = useSiteMinute(props.timeZone);
  /** Each site fact's value by key, for Checks (a fact the page uses that is empty). */
  const factMap = useMemo(() => Object.fromEntries((props.facts ?? []).map((f) => [f.key, f.value])), [props.facts]);
  const router = useRouter();

  // ── Try it (lib/try-tests.ts): a second version of one section, shown to visitors at random ──
  const tryApi = `${props.api}/try`;
  const [tryData, setTryData] = useState<TryOverview | null>(null);
  const [tryError, setTryError] = useState('');
  const [tryDraft, setTryDraft] = useState<TryDraft | null>(null);
  const [previewB, setPreviewB] = useState(false);
  /** B was turned off because the draft's copy of its section changed: said under that section until B shows again. */
  const [draftChangedNote, setDraftChangedNote] = useState(false);
  const showB = useCallback((on: boolean) => {
    setPreviewB(on);
    if (on) setDraftChangedNote(false);
  }, []);
  /**
   * Show A, Show B and Try another version under a section each swap themselves for another control, so the keyboard
   * would be left on nothing: after the swap it goes to whatever stands there now (data-try-toggle), or to version B's
   * heading in the Try it panel.
   */
  const focusAfterTry = useRef<string | null>(null);
  useEffect(() => {
    const sel = focusAfterTry.current;
    if (!sel) return;
    focusAfterTry.current = null;
    const go = () => document.querySelector<HTMLElement>(sel)?.focus();
    if (document.querySelector(sel)) go();
    else requestAnimationFrame(go);
  });
  const loadTry = useCallback(async () => {
    const res = await fetch(tryApi).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { success?: boolean; data?: TryOverview; error?: string } | null;
    if (json?.success && json.data) {
      setTryData(json.data);
      setTryError('');
    } else setTryError(json?.error || 'Could not load the tests. Try again in a moment.');
  }, [tryApi]);
  useEffect(() => {
    // The panel's numbers, read once when the editor opens (and again after each change below).
    void loadTry();
  }, [loadTry]);
  const running = tryData?.running ?? null;
  /** Version B shown on the preview: the one being written, or the running test's. */
  const shownB: { sectionId: string; b: Section } | null = previewB ? (tryDraft ? { sectionId: tryDraft.sectionId, b: tryDraft.b } : running ? { sectionId: running.sectionId, b: running.b } : null) : null;
  const previewDoc = useCallback(
    (d: PageDoc): PageDoc | null =>
      shownB ? { ...d, sections: d.sections.map((x) => (x.id === shownB.sectionId ? { ...x, content: shownB.b.content, layout: shownB.b.layout } : x)) } : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownB?.sectionId, shownB?.b]
  );
  // Anything that changes the draft's copy of the section B is shown over (Undo, Redo, Ask AI, a template, History...)
  // turns B off, so the owner sees the change they just made to A instead of B hiding it. One rule for every way in,
  // so none can be missed; the rest of the page changes without turning B off.
  const shownBRef = useRef(shownB);
  shownBRef.current = shownB;
  const lastDraftRef = useRef<PageDoc | null>(null);
  const onDraftChange = useCallback((d: PageDoc) => {
    const before = lastDraftRef.current;
    lastDraftRef.current = d;
    const b = shownBRef.current;
    if (!before || !b) return;
    const copy = (doc: PageDoc) => JSON.stringify(doc.sections.find((x) => x.id === b.sectionId) ?? null);
    if (copy(before) === copy(d)) return;
    setPreviewB(false);
    setDraftChangedNote(true);
    ctxRef.current?.say('info', SHOWING_A_DRAFT_CHANGED);
  }, []);
  async function tryAct(body: { start?: { sectionId: string; b: Pick<Section, 'content' | 'layout'> }; end?: { id: number; action: 'keep-a' | 'keep-b' | 'stop' } }): Promise<string | null> {
    // Keep B changes the published page and the draft on the server: the draft is saved first, then the editor opens again.
    if (body.end?.action === 'keep-b' && ctxRef.current && !(await ctxRef.current.flush())) return 'Could not save the draft first. Try again.';
    const url = body.end ? `${tryApi}/${body.end.id}` : tryApi;
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body.end ? { action: body.end.action } : body.start) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { success?: boolean; data?: TryOverview; error?: string } | null;
    if (!json?.success || !json.data) return json?.error || 'Could not reach the site. Try again.';
    setTryData(json.data);
    if (body.end) {
      setPreviewB(false);
      setDraftChangedNote(false);
    }
    if (body.end?.action === 'keep-b') router.replace(`${window.location.pathname}?panel=try`);
    return null;
  }
  /** A check before Publish: the tested section was changed in the draft, which Publish would refuse. */
  const tryChecks = (d: PageDoc): PageCheck[] => {
    if (!running) return [];
    // Both as the page would keep them today, as Publish compares them (a section kind may have changed since).
    if (stillA(d, running, SECTION_DEFS)) return [];
    const now = d.sections.find((x) => x.id === running.sectionId);
    return [
      {
        id: 'try-edited',
        level: 'fix',
        text: `“${running.sectionName}” is being tested. Stop the test to edit this section, or put it back as it was.`,
        fix: { label: 'Put it back', run: () => ctxRef.current?.commit(now ? updateSection(ctxRef.current.doc, running.sectionId, () => running.a) : ctxRef.current.doc) },
      },
    ];
  };

  async function refreshMenus() {
    const m = await fetchMenus();
    if (!m) return;
    setMenus(m);
    setMenusVersion((v) => v + 1);
  }

  /** Publish put the draft's logo on the site: the menus here follow, with menu edits still waiting in this tab. */
  async function logoPublished(logo: PageLogo | null) {
    const before = menus;
    // At once: an upload that lands before the page is drawn again is picked over this one.
    siteLogoRef.current = logo;
    setMenus((m) => ({ ...m, headerInfo: { logo, fields: m.headerInfo?.fields ?? [] } }));
    const now = await fetchMenus();
    if (!now) return;
    carryLogo(before, now);
    setMenus(now);
    setMenusVersion((v) => v + 1);
  }

  /** `logoChanged`: the owner was told that another logo is on the site since. That one is shown as the site's from now on, and
   *  trying again means "mine, over that one". Any other failure asks nothing about logos, so it settles nothing about them. */
  async function publishFailed(logoChanged: boolean) {
    if (ctxRef.current?.doc.logo === undefined) return;
    const now = await fetchMenus();
    const ctx = ctxRef.current;
    if (!now || ctx.doc.logo === undefined) return;
    const live = now.headerInfo?.logo ?? null, there = sameLogo(live, ctx.doc.logo);
    if (!logoChanged && !there) return;
    if (!sameLogo(live, siteLogoRef.current)) {
      carryLogo(menus, now);
      siteLogoRef.current = live;
      setMenus(now);
      setMenusVersion((v) => v + 1);
    }
    // It went out after all, and only the answer got lost: nothing waits any more.
    if (there) ctx.forgetLogo();
    else ctx.logoOver(logoKey(live));
  }

  /** The header menu dragged on the preview: saved straight away (menus are not part of a page's draft). */
  async function moveMenuLink(nav: string, from: number, to: number): Promise<string | null> {
    if (nav !== 'header') return null;
    const res = await fetch('/api/admin/site-menus', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ move: { from, to }, revision: menus.revision }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) return json.error || 'Could not save the menu';
    void refreshMenus();
    return null;
  }

  const panels: EditorPanel[] = [
    ...(answers
      ? [
          {
            id: 'answers',
            label: 'Answers',
            icon: <ClipboardText size={20} aria-hidden="true" />,
            render: (ctx: PanelContext) => (
              <AnswersPanel ctx={ctx} answers={answers} starter={starterForAnswers ? props.initial.builtIn : undefined}
                ai={!!props.ai} locked={running?.sectionId ?? shownB?.sectionId} followUp={followUp} />
            ),
          },
        ]
      : []),
    {
      id: 'pages',
      label: 'Pages',
      icon: <Files size={20} aria-hidden="true" />,
      render: (ctx) => <PagesPanel list={pageList} current={info.key} ctx={ctx} onSettings={info.shareable ? () => setSettingsOpen(true) : undefined} />,
    },
    {
      id: 'style',
      label: 'Style',
      icon: <Palette size={20} aria-hidden="true" />,
      render: (ctx) => <StylePanel ctx={ctx} siteTheme={siteTheme} platformOwner={platformOwner} offline={props.offline} />,
      dot: (doc) => !!doc.look,
    },
    {
      id: 'menus',
      label: 'Website links',
      icon: <List size={20} aria-hidden="true" />,
      render: (ctx) => (
        <MenusForm
          key={menusVersion}
          menus={menus}
          pages={menuPages}
          compact
          onSaved={(m) => {
            // Its own Save changes the site at once. A logo changed there is the newer choice: one waiting in this draft would
            // undo it at the next Publish.
            if (!sameLogo(m.headerInfo?.logo ?? null, siteLogo)) ctxRef.current?.forgetLogo();
            setMenus(m);
            ctx.reloadPreview();
          }}
        />
      ),
    },
    {
      id: 'try',
      label: 'Section tests',
      icon: <ArrowsSplit size={20} aria-hidden="true" />,
      render: (ctx) => (
        <TryPanel ctx={ctx} data={tryData} error={tryError} draft={tryDraft} setDraft={setTryDraft} previewB={previewB} setPreviewB={showB} act={tryAct} />
      ),
      dot: () => !!running,
    },
  ];

  // The Classes section is offered only on sites with classes switched on (lib/sites.ts classes).
  // A page that already has one keeps it editable.
  const usesClasses = [props.initial.draft, props.initial.published].some((d) => d?.sections.some((x) => x.type === 'classes'));
  // One object for the editor's whole life: the editor keys its effects on it.
  const [defs] = useState(() => (hasClasses || usesClasses ? SECTION_DEFS : Object.fromEntries(Object.entries(SECTION_DEFS).filter(([k]) => k !== 'classes'))));

  async function saveCheckedDescription(before: string, description: string) {
    const response = await fetch(`${props.api}/settings/description`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ before, description }),
    });
    const json = await response.json().catch(() => null) as { success?: boolean; data?: { description: string }; error?: string } | null;
    if (!response.ok || !json?.success || !json.data) throw new Error(json?.error || 'Could not save the search description. Try again.');
    const saved = json.data.description;
    setInfo((current) => ({ ...current, description: saved }));
    ctxRef.current?.reloadPreview();
  }

  function reviewChecks(list: PageCheck[], ctx: PanelContext, renderFindings?: RenderReviewFindings) {
    const locked = running?.sectionId ?? shownB?.sectionId;
    const combinedSearch = info.shareable && list.some((check) => check.id === 'description') && list.some((check) => check.id === 'phrases');
    const targets = list.flatMap<ReviewTarget>((check) => {
      if (combinedSearch && check.id === 'phrases') return [];
      if (info.shareable && (check.id === 'description' || check.id === 'phrases')) {
        const terms = searchTerms(info.business?.search?.phrases ?? [], info.business?.search?.area ?? '')
          .slice(0, REVIEW_SEARCH_TERMS_MAX)
          .map((term) => term.slice(0, REVIEW_SEARCH_TERM_MAX).trim());
        return [{
          kind: 'search', label: 'Search description', findingId: check.id, finding: check.text,
          words: pageWords(ctx.doc, defs).slice(0, REVIEW_SEARCH_WORDS_MAX),
          current: info.description, terms, relatedFindingId: combinedSearch ? 'phrases' : undefined,
          save: (text) => saveCheckedDescription(info.description, text),
        }];
      }
      if (check.id === 'business') {
        return [{ kind: 'guide', label: 'Business details', finding: check.text, findingId: check.id,
          open: () => ctx.go('/admin/get-started#questions'), actionLabel: 'Open Get started' }];
      }
      const section = ctx.doc.sections.find((s) => s.id === check.section && s.id !== locked);
      const photos = section ? photoReviewTargets(section).filter((target) => target.checkId === check.id) : [];
      if (photos.length) return photos.map((photo) => ({ ...photo, findingId: check.id }));
      const id = check.section;
      const open = renderFindings ? undefined : id ? () => ctx.openSection(id) : check.fix?.run;
      return [{ kind: 'guide', label: check.text, finding: check.text, findingId: check.id, open, actionLabel: id ? undefined : check.fix?.label }];
    });
    const canEdit = targets.some((target) => target.kind === 'photo');
    const label = renderFindings ? 'Fix what AI can' : canEdit ? 'Write photo descriptions with AI'
      : targets.some((target) => target.kind === 'search') ? 'Draft search description with AI' : 'Suggest a fix with AI';
    return <ReviewAi label={label} targets={targets} facts={reviewFacts(answers ?? undefined)} renderFindings={renderFindings} onApply={canEdit ? (suggestions) => {
      const result = applyReviewSuggestions(ctx.doc, suggestions, locked);
      if (result.count) ctx.commit(result.doc);
      else ctx.say('info', 'These fields have changed. Ask AI to review the latest draft.');
    } : undefined} />;
  }

  return (
    <>
      <Editor
        {...props}
        initial={initial}
        openingNote={initial !== props.initial && logoIsOld(props.initial.draft!, startMenus.headerInfo?.logo ?? null) ? 'Your logo was changed somewhere else since. The older change that waited here is gone.' : undefined}
        onPublishFailed={(logoChanged) => void publishFailed(logoChanged)}
        pageName={info.name}
        pagePath={info.path}
        siteOrigin={info.liveOrigin ?? info.origin}
        notLive={info.custom}
        defs={defs}
        ImageField={ImageField}
        linkSuggestions={[...siteLinks, ...ownPages]}
        onPublished={(doc) => {
          setPublished(true);
          // Which sections can be tried follows the published page.
          void loadTry();
          const t = doc.look ? validateTheme(doc.look) : null;
          if (t?.ok) setSiteTheme(t.value);
          if (doc.logo !== undefined) void logoPublished(doc.logo);
        }}
        tileIcon={tileIcon}
        onNavMove={moveMenuLink}
        lookCss={lookCss}
        currentLook={styleSummary(siteTheme)}
        describeLook={describeLook}
        panels={panels}
        simpleStyle={ctx => <StylePanel ctx={ctx} siteTheme={siteTheme} simple offline={props.offline} />}
        siteLogo={siteLogo}
        simpleLogo={ctx => <LogoPanel draft={ctx.doc.logo} live={siteLogo} onChange={setDraftLogo} />}
        styleByDefault={props.styleByDefault}
        contextRef={ctxRef}
        checks={(d) =>
          pageChecks(
            d,
            info.shareable ? { description: info.description, shareImage: info.shareImage, noindex: info.noindex, openSettings: () => setSettingsOpen(true) } : undefined,
            info.business,
            movedLinks?.length
              ? {
                  list: movedLinks,
                  relink: (from, to) => {
                    const ctx = ctxRef.current;
                    if (ctx) ctx.commit(relinkDoc(ctx.doc, from, to));
                  },
                }
              : undefined,
            now
          )
            .concat(props.facts ? factChecks(d, factMap, defs) : [])
            .concat(tryChecks(d))
        }
        checkAction={props.ai ? (check, ctx) => reviewChecks([check], ctx) : undefined}
        checksAction={props.ai ? reviewChecks : undefined}
        previewDoc={previewDoc}
        onDraftChange={onDraftChange}
        onPreviewEdit={(id, path, value) => {
          // Typed into version B on the preview: it changes B, never A or the draft. The rest of the page edits as usual.
          const to = previewChangeGoesTo(id, shownB, tryDraft, running);
          if (to === 'b') {
            // Several keystrokes can arrive before React draws again: each builds on the newest B.
            setTryDraft((d) => (d && d.sectionId === id ? { ...d, b: { ...d.b, content: setPath(d.b.content, path, value) } } : d));
            return 'kept';
          }
          // A running test's B can't change; nor can A (Publish would refuse it).
          if (to === 'refuse') {
            ctxRef.current?.say('info', 'This section is being tested. Stop the test to edit it.');
            return 'refused';
          }
          return false;
        }}
        onPreviewMoveItem={(id, key, from, to) => {
          // An item dragged in version B on the preview: B's order, never A's in the draft (the next Publish would ship it).
          const goes = previewChangeGoesTo(id, shownB, tryDraft, running);
          if (goes === 'b') {
            setTryDraft((d) => (d && d.sectionId === id ? { ...d, b: moveListItem({ version: 1, sections: [d.b] }, id, key, from, to).sections[0] } : d));
            return 'kept';
          }
          if (goes === 'refuse') {
            ctxRef.current?.say('info', 'This section is being tested. Stop the test to change it.');
            return 'refused';
          }
          return false;
        }}
        onPreviewAddItem={(id, key, item) => {
          const goes = previewChangeGoesTo(id, shownB, tryDraft, running);
          if (goes === 'b') {
            setTryDraft((d) => {
              if (!d || d.sectionId !== id) return d;
              const has = d.b.content[key];
              return { ...d, b: { ...d.b, content: { ...d.b.content, [key]: [...(Array.isArray(has) ? has as typeof item[] : []), item] } } };
            });
            return 'kept';
          }
          if (goes === 'refuse') {
            ctxRef.current?.say('info', 'This section is being tested. Stop the test to change it.');
            return 'refused';
          }
          return false;
        }}
        sectionLock={(sec) => (shownB?.sectionId === sec.id ? LOOKING_AT_B : null)}
        sectionExtra={(sec) => {
          if (shownB?.sectionId === sec.id) {
            return (
              <button
                type="button"
                className={styles.tryBtn}
                data-try-toggle
                onClick={() => {
                  focusAfterTry.current = '[data-try-toggle]';
                  setPreviewB(false);
                }}
              >
                <ArrowsSplit size={14} aria-hidden="true" /> Show A
              </button>
            );
          }
          if (tryDraft?.sectionId === sec.id) {
            // B is being written but A shows (Show A, or the draft's A changed): bring B back, never a fresh copy of A.
            return (
              <>
                {draftChangedNote && (
                  <p className={styles.tryNote} role="status" data-try-note>
                    {SHOWING_A_DRAFT_CHANGED}
                  </p>
                )}
                <button
                  type="button"
                  className={styles.tryBtn}
                  data-try-toggle
                  onClick={() => {
                    focusAfterTry.current = '[data-try-toggle]';
                    showB(true);
                  }}
                >
                  <ArrowsSplit size={14} aria-hidden="true" /> Show B
                </button>
              </>
            );
          }
          if (running?.sectionId === sec.id) {
            return (
              <>
                {draftChangedNote && (
                  <p className={styles.tryNote} role="status" data-try-note>
                    {SHOWING_A_DRAFT_CHANGED}
                  </p>
                )}
                <p className={styles.tryNote}>
                This section is being tested. Stop the test to edit it.{' '}
                <button type="button" className={styles.linkBtn} data-try-toggle onClick={() => ctxRef.current?.show('try')}>
                  See how it is going
                </button>
                </p>
              </>
            );
          }
          const option = !running && !tryData?.blocked ? tryData?.sections.find((o) => o.id === sec.id && !o.problem) : undefined;
          if (!option) return null;
          return (
            <button
              type="button"
              className={styles.tryBtn}
              onClick={() => {
                setTryDraft({ sectionId: option.id, name: option.name, a: option.section, b: { id: option.section.id, type: option.section.type, content: { ...option.section.content }, layout: { ...option.section.layout } } });
                showB(true);
                focusAfterTry.current = '[data-try-b-head]';
                ctxRef.current?.show('try');
              }}
            >
              <ArrowsSplit size={14} aria-hidden="true" /> Try another version
            </button>
          );
        }}
        moreItems={info.shareable ? [{ label: 'Page settings', icon: <GearSix size={16} aria-hidden="true" />, onSelect: () => setSettingsOpen(true) }] : undefined}
      />
      {info.shareable && (
        <PageSettings
          info={info}
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onSaved={(i) => {
            setInfo(i);
            // A new address or the header menu may have changed the menus on every page.
            void refreshMenus();
            ctxRef.current?.reloadPreview();
          }}
          published={published}
          targets={menuPages}
          suggest={!!props.ai}
        />
      )}
    </>
  );
}
