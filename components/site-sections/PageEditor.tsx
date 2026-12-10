'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Article,
  BookOpen,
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
  TextT,
  X,
  type Icon,
} from '@phosphor-icons/react';
import Editor, { type EditorPanel, type EditorProps, type PanelContext } from '@/components/builder/Editor';
import { DEFAULT_THEME, themeCss, validateTheme, type SiteTheme } from '@/lib/site-theme';
import type { SiteMenus } from '@/lib/site-menus';
import type { ImageFieldProps } from '@/components/builder/Fields';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import SiteStyleControls from '@/components/admin-ui/SiteStyleControls';
import MenusForm from '@/components/admin-ui/MenusForm';
import NewPageForm from '@/components/admin-ui/NewPageForm';
import { slugFromTitle } from '@/lib/page-slugs';
import { SECTION_DEFS } from './defs';
import { pageChecks, type BusinessForChecks } from './checks';
import styles from './PageEditor.module.css';
import { fillPage, profileProgress, type SiteProfile } from '@/lib/site-profile';
import { validateDoc } from '@/lib/builder/validate';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { useSite } from '@/components/SiteProvider';

/** Photos in the page editor use the shop's own uploader (phone camera, resizing, R2). */
function ImageField({ value, onChange, folder, onPick }: ImageFieldProps) {
  return <PhotoPicker value={value ? [value] : []} onChange={(urls) => onChange(urls[0] ?? '')} folder={folder} single onLibraryPick={onPick} />;
}

const TILE_ICONS: Record<string, Icon> = {
  hero: FrameCorners,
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
  /** Home only: the Get started answers its business details fall back to, for Checks (checks.ts). */
  business?: BusinessForChecks;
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
  'defs' | 'ImageField' | 'linkSuggestions' | 'pageName' | 'pagePath' | 'notLive' | 'onPublished' | 'lookCss' | 'panels' | 'titlePanel' | 'moreItems' | 'onNavMove' | 'tileIcon' | 'contextRef' | 'checks'
> & {
  info: PageEditorInfo;
  ownPages: { href: string; label: string }[];
  /** The site's own pages in its words (links.ts siteLinks), offered in link fields. */
  siteLinks: { href: string; label: string }[];
  pageList: PageList;
  /** The site style visitors see now (the Style panel starts from it). */
  siteTheme: SiteTheme;
  menus: SiteMenus;
  /** Pages a menu link can point to. */
  menuPages: { href: string; label: string }[];
  /** The client's Get started answers (lib/site-profile.ts), when they gave any. */
  answers?: SiteProfile | null;
};

/** A page's settings: the search description and share picture, and for a custom page its name and
 *  address, plus Unpublish and Delete. Opened from the Pages panel or the More menu. */
function PageSettings({ info, open, onClose, onSaved, published }: { info: PageEditorInfo; open: boolean; onClose: () => void; onSaved: (i: PageEditorInfo) => void; published: boolean }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(info.name);
  const [slug, setSlug] = useState(info.path.slice(1));
  const [description, setDescription] = useState(info.description);
  const [shareImage, setShareImage] = useState(info.shareImage);
  const [inHeader, setInHeader] = useState(info.inHeader);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { title: string; path: string; description: string; shareImage: string } };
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
    const d = await call('PATCH', info.custom ? { title, slug, description, shareImage, ...(inHeader !== info.inHeader ? { inHeader } : {}) } : { description, shareImage });
    if (!d) return;
    onSaved({ ...info, name: d.title, path: info.custom ? d.path : info.path, description: d.description, shareImage: d.shareImage, inHeader });
    ref.current?.close();
  }

  async function unpublish() {
    if (!window.confirm(`Take “${info.name}” off the site? It is kept here as a draft, and its links are taken out of the menus.`)) return;
    if (!(await call('POST', { action: 'unpublish' }))) return;
    ref.current?.close();
    router.refresh();
  }

  async function remove() {
    if (!window.confirm(`Delete “${info.name}” and its history? Its links are taken out of the menus. This cannot be undone.`)) return;
    if ((await call('DELETE')) === undefined) return;
    ref.current?.close();
    // Its draft is gone with it: nothing to save first.
    router.push('/admin/pages');
    router.refresh();
  }

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby="ps-title" onClose={onClose}>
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
              <p className={styles.help}>Small letters, numbers and dashes. Menus follow a new address; links you typed into pages do not.</p>
            </div>
            <label className={styles.check}>
              <input type="checkbox" checked={inHeader} disabled={!published && !inHeader} onChange={(e) => setInHeader(e.target.checked)} />
              <span>Show in the header menu</span>
            </label>
            <p className={styles.help}>
              {published || inHeader
                ? 'Adds the page at the end of the header menu, with its name. Change the order in Menus, or by dragging the menu on the page.'
                : 'Publish the page first; then it can go in the header menu.'}
            </p>
          </>
        )}
        <div className={styles.field}>
          <label htmlFor="ps-desc" className={styles.label}>Search description <span className={styles.optional}>optional</span></label>
          <textarea id="ps-desc" className={styles.input} rows={3} value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
          <p className={styles.help}>One or two sentences search engines may show under the page name, also shown when the page is shared.</p>
        </div>
        <div className={styles.field}>
          <span className={styles.label}>Share picture <span className={styles.optional}>optional</span></span>
          <ImageField value={shareImage} onChange={setShareImage} folder="page-share" />
          <p className={styles.help}>Shown when a link to this page is sent in a message or posted online. Without one, the page&rsquo;s first photo is used.</p>
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="submit" className={styles.primary} disabled={busy}>Save</button>
          {info.custom && published && <button type="button" className={styles.secondary} onClick={unpublish} disabled={busy}>Unpublish</button>}
          {info.custom && <button type="button" className={styles.danger} onClick={remove} disabled={busy}>Delete page</button>}
        </div>
      </form>
    </dialog>
  );
}

/** A template's look (already checked by the server) as the preview's CSS. */
function lookCss(look: Record<string, unknown>): string {
  const v = validateTheme(look);
  return v.ok ? themeCss(v.value) : '';
}

const sameTheme = (a: SiteTheme, b: SiteTheme) => a.palette === b.palette && a.accent === b.accent && a.fonts === b.fonts && a.buttons === b.buttons;

/** The menus as saved now (they change outside this page: on the preview, or in Page settings). */
async function fetchMenus(): Promise<SiteMenus | null> {
  const res = await fetch('/api/admin/site-menus').catch(() => null);
  const json = (await res?.json().catch(() => null)) as { success?: boolean; data?: SiteMenus } | null;
  return json?.success && json.data ? json.data : null;
}

/** Pages panel: every page of the site, one click from the one being edited. */
function PagesPanel({ list, current, ctx, onSettings }: { list: PageList; current: string; ctx: PanelContext; onSettings?: () => void }) {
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
      {list.groups.map((g) => (
        <section key={g.id} className={styles.pageGroup} aria-labelledby={`pp-${g.id}`}>
          <h3 id={`pp-${g.id}`} className={styles.groupTitle}>{g.title}</h3>
          <ul className={styles.pageRows}>{g.pages.map(row)}</ul>
        </section>
      ))}
      <section className={styles.pageGroup} aria-labelledby="pp-own">
        <h3 id="pp-own" className={styles.groupTitle}>Your own pages</h3>
        {list.own.length > 0 ? (
          <ul className={styles.pageRows}>{list.own.map(row)}</ul>
        ) : (
          <p className={styles.panelHelp}>For anything that needs a page of its own: questions, a gift guide, care instructions, events.</p>
        )}
        <NewPageForm go={ctx.go} />
      </section>
    </>
  );
}

/** Style panel: the site style, kept in this page's draft until Publish (as a template's look is). */
/** Your answers: puts the client's Get started answers into the open page's draft (Undo takes it back). */
function AnswersPanel({ ctx, answers }: { ctx: PanelContext; answers: SiteProfile }) {
  const { answered, total } = profileProgress(answers);
  // What the last press did, kept here: the top bar's note is soon replaced by "Draft saved".
  const [note, setNote] = useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);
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
    ctx.commit(v.value);
    const parts = [r.filled.length ? `Filled ${r.filled.join(', ')}` : '', r.added.length ? `${r.filled.length ? 'added' : 'Added'} ${r.added.join(', ')}` : ''].filter(Boolean).join('; ');
    setNote({ tone: 'ok', text: `${parts}. Undo takes it back; nothing is live until you publish.` });
  }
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
      <p className={styles.panelHelp}>
        <button type="button" className={styles.linkBtn} onClick={() => ctx.go('/admin/get-started')}>
          Change the answers
        </button>
      </p>
    </div>
  );
}

function StylePanel({ ctx, siteTheme }: { ctx: PanelContext; siteTheme: SiteTheme }) {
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
  return (
    <>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Site style</h2>
      </div>
      <p className={styles.panelHelp}>Colours, fonts and buttons for every page. Try them here on this page; visitors see them when you publish.</p>
      {ctx.doc.look && (
        <div className={styles.changed} role="note">
          <p>This draft changes the site style.</p>
          <button type="button" className={styles.link} onClick={() => setLook(siteTheme)}>Keep the current style</button>
        </div>
      )}
      <SiteStyleControls value={value} onChange={setLook} />
      <div>
        <button
          type="button"
          className={styles.secondary}
          disabled={sameTheme(value, DEFAULT_THEME)}
          onClick={() => {
            setLook(DEFAULT_THEME);
            ctx.say('info', 'The original look is in your draft. Publish to make it live, or Undo.');
          }}
        >
          Original look
        </button>
      </div>
    </>
  );
}

/** 4U3D's page editor: the builder's Editor with this site's sections, uploader, pages, style and menus. */
export default function PageEditor({ info: start, ownPages, siteLinks, pageList, siteTheme: startTheme, menus: startMenus, menuPages, answers, ...props }: Props) {
  const [info, setInfo] = useState(start);
  const [published, setPublished] = useState(!!props.initial.published);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const hasClasses = !!useSite().classes;
  // The live site style: a published look becomes it.
  const [siteTheme, setSiteTheme] = useState(startTheme);
  const [menus, setMenus] = useState(startMenus);
  // Bumped when the menus change outside the Menus panel, so its form starts again from them.
  const [menusVersion, setMenusVersion] = useState(0);
  const ctxRef = useRef<PanelContext | null>(null);

  async function refreshMenus() {
    const m = await fetchMenus();
    if (!m) return;
    setMenus(m);
    setMenusVersion((v) => v + 1);
  }

  /** The header menu dragged on the preview: saved straight away (menus are not part of a page's draft). */
  async function moveMenuLink(nav: string, from: number, to: number): Promise<string | null> {
    if (nav !== 'header') return null;
    const res = await fetch('/api/admin/site-menus', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ move: { from, to } }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) return json.error || 'Could not save the menu';
    void refreshMenus();
    return null;
  }

  const panels: EditorPanel[] = [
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
      render: (ctx) => <StylePanel ctx={ctx} siteTheme={siteTheme} />,
      dot: (doc) => !!doc.look,
    },
    ...(answers
      ? [
          {
            id: 'answers',
            label: 'Answers',
            icon: <ClipboardText size={20} aria-hidden="true" />,
            render: (ctx: PanelContext) => <AnswersPanel ctx={ctx} answers={answers} />,
          },
        ]
      : []),
    {
      id: 'menus',
      label: 'Menus',
      icon: <List size={20} aria-hidden="true" />,
      render: (ctx) => (
        <MenusForm
          key={menusVersion}
          menus={menus}
          pages={menuPages}
          compact
          onSaved={(m) => {
            setMenus(m);
            ctx.reloadPreview();
          }}
        />
      ),
    },
  ];

  // The Classes section is offered only on sites with classes switched on (lib/sites.ts classes).
  // A page that already has one keeps it editable.
  const usesClasses = [props.initial.draft, props.initial.published].some((d) => d?.sections.some((x) => x.type === 'classes'));
  // One object for the editor's whole life: the editor keys its effects on it.
  const [defs] = useState(() => (hasClasses || usesClasses ? SECTION_DEFS : Object.fromEntries(Object.entries(SECTION_DEFS).filter(([k]) => k !== 'classes'))));

  return (
    <>
      <Editor
        {...props}
        pageName={info.name}
        pagePath={info.path}
        notLive={info.custom}
        defs={defs}
        ImageField={ImageField}
        linkSuggestions={[...siteLinks, ...ownPages]}
        onPublished={(doc) => {
          setPublished(true);
          const t = doc.look ? validateTheme(doc.look) : null;
          if (t?.ok) setSiteTheme(t.value);
        }}
        tileIcon={tileIcon}
        onNavMove={moveMenuLink}
        lookCss={lookCss}
        panels={panels}
        titlePanel="pages"
        contextRef={ctxRef}
        checks={(d) => pageChecks(d, info.shareable ? { description: info.description, shareImage: info.shareImage, openSettings: () => setSettingsOpen(true) } : undefined, info.business)}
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
        />
      )}
    </>
  );
}
