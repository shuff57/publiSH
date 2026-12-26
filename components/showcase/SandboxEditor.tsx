'use client';

// publiSH's editor sandbox (app/demo/[key]/edit): the real page editor that clients use, on one
// template's sample site, with nothing saved anywhere but this browser tab. Publishing "works": the
// preview shows the result, and the note says what would happen on a real site.
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Editor from '@/components/builder/Editor';
import type { EditorStore } from '@/components/builder/editor-store';
import type { ImageFieldProps } from '@/components/builder/Fields';
import type { GalleryTemplate } from '@/components/builder/TemplateGallery';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { pageChecks } from '@/components/site-sections/checks';
import type { PageDoc } from '@/lib/builder/types';
import { themeCss, validateTheme } from '@/lib/site-theme';
import styles from './SandboxEditor.module.css';
import Wordmark from './Wordmark';

/** Where this template's sandbox keeps its draft and its "published" page and look. */
export const sandboxKeys = (templateKey: string) => ({
  draft: `publish:sandbox:${templateKey}:draft`,
  published: `publish:sandbox:${templateKey}:published`,
  look: `publish:sandbox:${templateKey}:look`,
});

const read = <T,>(k: string): T | null => {
  try {
    const v = sessionStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
};
const write = (k: string, v: unknown) => {
  try {
    if (v === null) sessionStorage.removeItem(k);
    else sessionStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

function sandboxStore(templateKey: string): EditorStore {
  const k = sandboxKeys(templateKey);
  return {
    async saveDraft(doc) {
      write(k.draft, doc);
    },
    async publish(doc) {
      // A template's look becomes this sample's site style, as it would on a real site.
      const { look, ...page } = doc;
      if (look) write(k.look, look);
      write(k.published, page);
      write(k.draft, null);
      return { versions: [] };
    },
    async schedule(_doc, at) {
      return { scheduledAt: at };
    },
    async unschedule() {},
    async discard() {
      write(k.draft, null);
    },
    async version() {
      return null;
    },
  };
}

/** Photos come from the templates' own set (a real site uploads its own). */
function photoField(photos: string[]) {
  return function SandboxImageField({ value, onChange }: ImageFieldProps) {
    const ref = useRef<HTMLDialogElement>(null);
    return (
      <div className={styles.field}>
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small preview of a template photo
          <img src={value} alt="" className={styles.current} />
        ) : (
          <span className={styles.none}>No photo</span>
        )}
        <div className={styles.fieldActions}>
          <button type="button" className={styles.choose} onClick={() => ref.current?.showModal()}>Choose a photo</button>
          {value && <button type="button" className={styles.remove} onClick={() => onChange('')}>Remove</button>}
        </div>
        <dialog ref={ref} className={styles.dialog} aria-label="Choose a photo">
          <div className={styles.dialogHead}>
            <p>On your own site you upload your own photos, straight from a phone. Here, pick one of the samples.</p>
            <button type="button" className={styles.choose} onClick={() => ref.current?.close()}>Close</button>
          </div>
          <ul className={styles.grid}>
            {photos.map((src) => (
              <li key={src}>
                <button type="button" aria-pressed={src === value} onClick={() => { onChange(src); ref.current?.close(); }}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- template photo thumbnails */}
                  <img src={src} alt="" loading="lazy" />
                </button>
              </li>
            ))}
          </ul>
        </dialog>
      </div>
    );
  };
}

interface Props {
  templateKey: string;
  label: string;
  name: string;
  art: boolean;
  /** The template's page, without its look. */
  doc: PageDoc;
  templates: GalleryTemplate[];
  categories: { key: string; label: string }[];
  photos: string[];
  /** Ask AI is set up on this Worker (its AI_API_KEY secret). */
  ai: boolean;
}

export default function SandboxEditor({ templateKey, label, name, art, doc, templates, categories, photos, ai }: Props) {
  // What this tab already did here: drawn after loading, so the server's first paint never differs.
  const storageKey = art ? `${templateKey}:art` : templateKey;
  const route = `/demo/${templateKey}`;
  const query = art ? '?art=1' : '';
  const view = `${route}/view${query}`;
  const [saved, setSaved] = useState<{ draft: PageDoc | null; published: PageDoc } | null>(null);
  useEffect(() => {
    const k = sandboxKeys(storageKey);
    // Reading this tab's earlier work once, after load, is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved({ draft: read<PageDoc>(k.draft), published: read<PageDoc>(k.published) ?? doc });
  }, [storageKey, doc]);
  const store = useMemo(() => sandboxStore(storageKey), [storageKey]);
  const ImageField = useMemo(() => photoField(photos), [photos]);
  const lookCss = (look: Record<string, unknown>) => {
    const v = validateTheme(look);
    return v.ok ? themeCss(v.value) : '';
  };

  return (
    <>
      <div className={styles.banner} role="region" aria-label="Sandbox">
        <Link href="/" className={styles.brand} aria-label="publiSH home"><Wordmark className={styles.mark} /></Link>
        <p className={styles.what}>
          <strong>The real editor</strong>, on the {label} sample. Nothing you change is saved: close the tab and it is gone.
        </p>
        <Link href={view} className={styles.ghost}>Back</Link>
        {!art && <Link href={`/start?template=${encodeURIComponent(templateKey)}`} className={styles.cta}>Start with this one</Link>}
      </div>
      {saved && (
        <Editor
          pageName={`${name}, home page`}
          pagePath={`${route}${query}`}
          api="/sandbox"
          canvasUrl={`${route}/canvas${query}`}
          backHref={view}
          defs={SECTION_DEFS}
          checks={(d) => pageChecks(d)}
          initial={{ draft: saved.draft, published: saved.published, builtIn: doc, publishedAt: null, versions: [] }}
          ImageField={ImageField}
          linkSuggestions={[{ href: '/', label: 'Home' }, { href: '/#menu', label: 'The menu' }, { href: '/custom', label: 'Requests' }]}
          publishNote="This is a sample, so nothing went live. On your own site, visitors would see it now."
          lookCss={lookCss}
          templates={templates}
          templateCategories={categories}
          store={store}
          backLabel="Sample"
          viewLink={false}
          // The sandbox strip stays above the editor (SandboxEditor.module.css).
          top={60}
          ai={ai ? { endpoint: '/api/sandbox/ai', note: 'Three AI edits a day on the sample. Your own plan comes with hundreds a month.' } : undefined}
        />
      )}
    </>
  );
}
