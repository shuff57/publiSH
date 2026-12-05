'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Article,
  BookOpen,
  ClockCounterClockwise,
  Columns,
  Cube,
  CursorClick,
  EnvelopeSimple,
  FrameCorners,
  GearSix,
  Image as ImageIcon,
  ArrowsVertical,
  ListBullets,
  MapTrifold,
  Megaphone,
  Minus,
  PlayCircle,
  Plus,
  Question,
  Quotes,
  Sparkle,
  SquaresFour,
  TextT,
  X,
  type Icon,
} from '@phosphor-icons/react';
import Editor, { type EditorProps } from '@/components/builder/Editor';
import { themeCss, validateTheme } from '@/lib/site-theme';
import type { ImageFieldProps } from '@/components/builder/Fields';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import { slugFromTitle } from '@/lib/page-slugs';
import { SECTION_DEFS } from './defs';
import { SITE_LINKS } from './links';
import styles from './PageEditor.module.css';

/** Photos in the page editor use the shop's own uploader (phone camera, resizing, R2). */
function ImageField({ value, onChange, folder }: ImageFieldProps) {
  return <PhotoPicker value={value ? [value] : []} onChange={(urls) => onChange(urls[0] ?? '')} folder={folder} single />;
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
  cta: Megaphone,
  contact: EnvelopeSimple,
  buttons: CursorClick,
  photo: ImageIcon,
  divider: Minus,
  map: MapTrifold,
  spacer: ArrowsVertical,
  menuHero: Sparkle,
  menuCard: ListBullets,
  pieceGallery: Cube,
  guestBook: BookOpen,
  pastMenus: ClockCounterClockwise,
};

/** The header menu dragged on the preview: saved straight away (menus are not part of a page's draft). */
async function moveMenuLink(nav: string, from: number, to: number): Promise<string | null> {
  if (nav !== 'header') return null;
  const res = await fetch('/api/admin/site-menus', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ move: { from, to } }) });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
  return res.ok && json.success ? null : json.error || 'Could not save the menu';
}

function tileIcon(type: string) {
  const I = TILE_ICONS[type] ?? Plus;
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
}

type Props = Omit<EditorProps, 'defs' | 'ImageField' | 'linkSuggestions' | 'pageName' | 'pagePath' | 'notLive' | 'barExtra' | 'onPublished' | 'lookCss'> & {
  info: PageEditorInfo;
  ownPages: { href: string; label: string }[];
};

/** A page's settings: the search description and share picture, and for a custom page its name and
 *  address, plus Unpublish and Delete. */
function PageSettings({ info, onSaved, published }: { info: PageEditorInfo; onSaved: (i: PageEditorInfo) => void; published: boolean }) {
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
    router.push('/admin/pages');
    router.refresh();
  }

  return (
    <>
      <button type="button" className={styles.settingsBtn} onClick={() => ref.current?.showModal()}>
        <GearSix size={16} aria-hidden="true" /> Page settings
      </button>
      <dialog ref={ref} className={styles.dialog} aria-labelledby="ps-title">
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
                <input id="ps-name" className={styles.input} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
                <p className={styles.help}>Shown in the browser tab, and as the menu words when you add it to a menu.</p>
              </div>
              <div className={styles.field}>
                <label htmlFor="ps-slug" className={styles.label}>Address</label>
                <div className={styles.slug}>
                  <span aria-hidden="true">/</span>
                  <input id="ps-slug" className={styles.input} value={slug} maxLength={60} autoCapitalize="none" spellCheck={false} onChange={(e) => setSlug(e.target.value)} />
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
                  ? 'Adds the page at the end of the header menu, with its name. Change the order by dragging the menu on any page here, or under Pages.'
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
    </>
  );
}

/** A template's look (already checked by the server) as the preview's CSS. */
function lookCss(look: Record<string, unknown>): string {
  const v = validateTheme(look);
  return v.ok ? themeCss(v.value) : '';
}

/** 3D4U's page editor: the builder's Editor with this site's sections, uploader, pages and settings. */
export default function PageEditor({ info: start, ownPages, ...props }: Props) {
  const [info, setInfo] = useState(start);
  const [published, setPublished] = useState(!!props.initial.published);
  return (
    <Editor
      {...props}
      pageName={info.name}
      pagePath={info.path}
      notLive={info.custom}
      defs={SECTION_DEFS}
      ImageField={ImageField}
      linkSuggestions={[...SITE_LINKS, ...ownPages]}
      onPublished={() => setPublished(true)}
      tileIcon={tileIcon}
      onNavMove={moveMenuLink}
      lookCss={lookCss}
      barExtra={info.shareable ? <PageSettings info={info} onSaved={setInfo} published={published} /> : undefined}
    />
  );
}
