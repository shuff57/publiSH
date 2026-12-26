'use client';

// The Templates gallery inside the page editor: a "Kind of business" picker, a few template cards at a time
// (a screenshot of its top, or a drawn miniature), and a full-size Preview of the real page before
// anything changes. "Use this template" hands it to the editor, which puts it in the draft.
import { useState } from 'react';
import { ArrowLeft, Desktop, DeviceMobile, X } from '@phosphor-icons/react';
import type { PageDoc } from '@/lib/builder/types';
import Choices, { ShowAllChoices } from '@/components/admin-ui/Choices';
import { Picker } from '@/components/admin-ui/Tasks';
import TemplateThumb from './TemplateThumb';
import styles from './TemplateGallery.module.css';

export interface GalleryTemplate {
  key: string;
  label: string;
  description: string;
  doc: PageDoc;
  category?: string;
  /** The sample business in its preview. */
  sample?: string;
  /** It brings its own colours and fonts. */
  ownLook?: boolean;
  /** A 16:10 screenshot of the top of the page. */
  preview?: string;
  /** The site's own extra word when it is loaded (e.g. what publishing it also changes). */
  note?: string;
}

interface Props {
  templates: GalleryTemplate[];
  categories: { key: string; label: string }[];
  /** The live page for one template, for the Preview frame. */
  previewUrl: (key: string) => string;
  onUse: (t: GalleryTemplate) => void;
  onClose: () => void;
}

export default function TemplateGallery({ templates, categories, previewUrl, onUse, onClose }: Props) {
  const [cat, setCat] = useState<string>('all');
  const [open, setOpen] = useState<GalleryTemplate | null>(null);
  // Where they were in the list, so coming back from a Preview does not start over.
  const [from, setFrom] = useState(0);
  const [view, setView] = useState<'desktop' | 'phone'>('desktop');
  const used = categories.filter((c) => templates.some((t) => t.category === c.key));
  const shown = cat === 'all' ? templates : templates.filter((t) => t.category === cat);

  if (open) {
    return (
      <div className={styles.preview}>
        <div className={styles.previewBar}>
          <button type="button" className={styles.ghost} onClick={() => setOpen(null)}>
            <ArrowLeft size={14} aria-hidden="true" /> All templates
          </button>
          <h2 id="tpl-title" className={styles.previewName}>
            {open.label}
            {open.ownLook && <span className={styles.badge}>Own colors and fonts</span>}
          </h2>
          <div className={styles.switch} role="group" aria-label="Preview size">
            <button type="button" aria-pressed={view === 'desktop'} onClick={() => setView('desktop')} aria-label="Computer view"><Desktop size={18} /></button>
            <button type="button" aria-pressed={view === 'phone'} onClick={() => setView('phone')} aria-label="Phone view"><DeviceMobile size={18} /></button>
          </div>
          <button type="button" className={styles.primary} onClick={() => onUse(open)}>Use this template</button>
          <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <p className={styles.previewNote}>
          Your site with this page{open.ownLook ? ' and its colors and fonts' : ''}. Nothing changes until you use it and press Publish.
        </p>
        <div className={styles.stage} data-view={view}>
          <iframe key={open.key} src={previewUrl(open.key)} title={`${open.label} template, preview`} className={styles.frame} />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.gallery}>
      <div className={styles.head}>
        <h2 id="tpl-title" className={styles.title}>Templates</h2>
        <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>
      <p className={styles.help}>
        Start this page from a ready-made design, with sample words and photos to replace. Preview any of them first. It goes into your draft; visitors see it, and its colors and fonts, only after you publish.
      </p>
      <Picker label="Kind of business" value={cat} onChange={(next) => { setCat(next); setFrom(0); }}
        options={[{ value: 'all', label: 'All templates' }, ...used.map((c) => ({ value: c.key, label: c.label }))]} />
      {/* A few at a time even in the page editor, whose panels otherwise show every choice at once. */}
      <ShowAllChoices.Provider value={false}>
      <Choices key={cat} as="ul" noun="templates" className={styles.grid} initialIndex={from} onPageChange={setFrom}
        labels={shown.map((t) => `${t.label} ${t.sample ?? ''}`)}>
        {shown.map((t) => (
          <li key={t.key} className={styles.card}>
            <button type="button" className={styles.shot} onClick={() => setOpen(t)} aria-label={`Preview ${t.label}`}>
              {t.preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- a small fixed screenshot in the admin
                <img src={t.preview} alt="" width={640} height={400} loading="lazy" />
              ) : (
                <TemplateThumb doc={t.doc} />
              )}
            </button>
            <div className={styles.meta}>
              <h3 className={styles.name}>{t.label}</h3>
              {t.ownLook && <span className={styles.badge}>Own colors and fonts</span>}
            </div>
            <p className={styles.text}>{t.description}</p>
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} onClick={() => setOpen(t)}>Preview</button>
              <button type="button" className={styles.primary} onClick={() => onUse(t)}>Use this template</button>
            </div>
          </li>
        ))}
      </Choices>
      </ShowAllChoices.Provider>
    </div>
  );
}
