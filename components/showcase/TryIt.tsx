'use client';

// publiSH's "Try it" panel (publiSH's own pages and the template demos, lib/showcase.ts): a visitor
// switches the page's design, the colours, fonts and buttons, and each section's layout, with the same
// choices the page editor offers (lib/site-theme.ts, lib/builder/layout.ts). Nothing is saved anywhere
// but this browser tab (sessionStorage), and Reset puts it all back. The page is first drawn with its
// own design and look on the server; saved choices are applied after it has loaded.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowCounterClockwise, SlidersHorizontal, X } from '@phosphor-icons/react';
import PageView from '@/components/site-sections/render';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import type { PageCtx } from '@/components/site-sections/context';
import { layoutControls } from '@/lib/builder/layout';
import { sectionName } from '@/lib/builder/ops';
import type { PageDoc, Section } from '@/lib/builder/types';
import type { ShopData } from '@/lib/site-pages';
import { PAIRINGS, PALETTES, SHAPES, paletteOf, themeCss, validateTheme, type SiteTheme } from '@/lib/site-theme';
import styles from './TryIt.module.css';

/** A template's colours, fonts and buttons, offered in the switcher bar. */
export interface TemplateLook {
  key: string;
  /** Its sample business, as visitors know it from the gallery. */
  label: string;
  look: SiteTheme;
}

export interface Design {
  id: string;
  /** The template it is built from, as a visitor reads it. */
  label: string;
  doc: PageDoc;
}

type Layouts = Record<string, Record<string, Record<string, string>>>; // design → section → key → value

interface Props {
  /** This page's own choices (design, layouts) are kept under this name. */
  pageKey: string;
  /** Colours, fonts and buttons are kept under this name: shared by publiSH's pages, one per demo. */
  themeKey: string;
  designs: Design[];
  baseTheme: SiteTheme;
  shop: ShopData;
  title: string;
  ctx?: PageCtx;
  /** For card pictures: no Try it button. */
  hideButton?: boolean;
  /** publiSH's pages: a bar under the header to switch design and template look in one click. */
  looks?: TemplateLook[];
}

const read = (k: string): unknown => {
  try {
    const v = sessionStorage.getItem(k);
    return v ? JSON.parse(v) : null;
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

/** Only choices this kind of section offers, with values from its own list. */
function cleanLayout(sec: Section, raw: unknown): Record<string, string> {
  const def = SECTION_DEFS[sec.type];
  if (!def || !raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const c of layoutControls(def)) {
    const v = (raw as Record<string, unknown>)[c.key];
    if (typeof v === 'string' && c.options.some((o) => o.value === v)) out[c.key] = v;
  }
  return out;
}

export default function TryIt({ pageKey, themeKey, designs, baseTheme, shop, title, ctx, hideButton, looks }: Props) {
  const [designId, setDesignId] = useState(designs[0].id);
  const [theme, setTheme] = useState<SiteTheme>(baseTheme);
  const [layouts, setLayouts] = useState<Layouts>({});
  const [open, setOpen] = useState(false);
  const [selId, setSelId] = useState<string | null>(null);
  // False until saved choices are read, so the defaults never overwrite them.
  const [ready, setReady] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const design = designs.find((d) => d.id === designId) ?? designs[0];

  // Saved choices, after the first paint (the server drew the defaults), checked before use.
  useEffect(() => {
    const t = validateTheme(read(themeKey));
    const page = read(pageKey) as { design?: unknown; layouts?: unknown } | null;
    const d = designs.find((x) => x.id === page?.design);
    const clean: Layouts = {};
    if (page?.layouts && typeof page.layouts === 'object') {
      for (const ds of designs) {
        const raw = (page.layouts as Record<string, unknown>)[ds.id];
        if (!raw || typeof raw !== 'object') continue;
        for (const sec of ds.doc.sections) {
          const l = cleanLayout(sec, (raw as Record<string, unknown>)[sec.id]);
          if (Object.keys(l).length) (clean[ds.id] ??= {})[sec.id] = l;
        }
      }
    }
    // Applying saved choices once, after load, is the point of this effect.
    if (t.ok) setTheme(t.value);
    if (d) setDesignId(d.id);
    setLayouts(clean);
    setReady(true);
  }, [designs, pageKey, themeKey]);

  useEffect(() => {
    if (!ready) return;
    write(themeKey, JSON.stringify(theme) === JSON.stringify(baseTheme) ? null : theme);
  }, [ready, theme, baseTheme, themeKey]);
  useEffect(() => {
    if (!ready) return;
    const plain = designId === designs[0].id && !Object.keys(layouts).length;
    write(pageKey, plain ? null : { design: designId, layouts });
  }, [ready, designId, layouts, designs, pageKey]);

  // The page as it is now: the chosen design, with this visitor's layout choices on top.
  const doc = useMemo<PageDoc>(() => {
    const mine = layouts[design.id] ?? {};
    return { ...design.doc, sections: design.doc.sections.map((s) => (mine[s.id] ? { ...s, layout: { ...s.layout, ...mine[s.id] } } : s)) };
  }, [design, layouts]);

  const sections = doc.sections.filter((s) => !s.hidden && SECTION_DEFS[s.type] && layoutControls(SECTION_DEFS[s.type]).length);
  const sel = sections.find((s) => s.id === selId) ?? null;

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const pick = (id: string) => {
    setSelId(id);
    document.querySelector(`[data-try-sid="${CSS.escape(id)}"] > *`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const setLayout = (secId: string, key: string, value: string) =>
    setLayouts((all) => ({ ...all, [design.id]: { ...all[design.id], [secId]: { ...all[design.id]?.[secId], [key]: value } } }));
  const reset = () => {
    setTheme(baseTheme);
    setDesignId(designs[0].id);
    setLayouts({});
    setSelId(null);
  };
  const changed = designId !== designs[0].id || Object.keys(layouts).length > 0 || JSON.stringify(theme) !== JSON.stringify(baseTheme);

  return (
    <>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style id="try-theme" dangerouslySetInnerHTML={{ __html: themeCss(theme) }} />
      {looks && (
        <div className={styles.bar} role="region" aria-label="Switch templates">
          {designs.length > 1 && (
            <div className={styles.barGroup} role="group" aria-label="Page design">
              <span className={styles.barLabel}>Layout</span>
              {designs.map((d) => (
                <button key={d.id} type="button" aria-pressed={d.id === designId} onClick={() => { setDesignId(d.id); setSelId(null); }}>
                  {d.label}
                </button>
              ))}
            </div>
          )}
          <div className={`${styles.barGroup} ${styles.barLooks}`} role="group" aria-label="Template look">
            <span className={styles.barLabel}>Look</span>
            {[{ key: 'publish', label: 'publiSH', look: baseTheme }, ...looks].map((l) => {
              const p = paletteOf(l.look.palette);
              const on = JSON.stringify(theme) === JSON.stringify(l.look);
              return (
                <button
                  key={l.key}
                  type="button"
                  className={styles.look}
                  aria-pressed={on}
                  title={l.label}
                  onClick={() => setTheme(l.look)}
                >
                  <i style={{ background: p.dark ? `linear-gradient(135deg, ${p.bg} 50%, ${paletteOf(p.dark).bg} 50%)` : p.bg }}>
                    <b style={{ background: l.look.accent ?? p.accent }} />
                  </i>
                  <span>{l.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <PageView
        key={design.id}
        doc={doc}
        shop={shop}
        title={title}
        ctx={ctx}
        wrap={(sec, node) => (
          <div key={sec.id} data-try-sid={sec.id} className={open && sec.id === selId ? styles.selected : styles.section}>
            {node}
          </div>
        )}
      />

      {!hideButton && <button
        ref={buttonRef}
        type="button"
        className={styles.fab}
        aria-expanded={open}
        aria-controls="try-panel"
        onClick={() => setOpen((o) => !o)}
        data-try-fab=""
      >
        <SlidersHorizontal size={18} aria-hidden="true" /> Try it
      </button>}

      <aside id="try-panel" ref={panelRef} className={styles.panel} hidden={!open} aria-labelledby="try-title" tabIndex={-1}>
        <div className={styles.head}>
          <h2 id="try-title" className={styles.title}>Try it</h2>
          <button type="button" className={styles.icon} onClick={() => { setOpen(false); buttonRef.current?.focus(); }} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <p className={styles.help}>Change this page the way you could change your own site. Nothing is saved; Reset puts it back.</p>

        {designs.length > 1 && (
          <fieldset className={styles.group}>
            <legend className={styles.legend}>Page design</legend>
            <div className={styles.chips}>
              {designs.map((d) => (
                <button key={d.id} type="button" aria-pressed={d.id === designId} onClick={() => { setDesignId(d.id); setSelId(null); }}>
                  {d.label}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Colours</legend>
          <div className={styles.swatches}>
            {PALETTES.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.swatch}
                aria-pressed={theme.palette === p.id}
                aria-label={p.name}
                title={p.name}
                onClick={() => setTheme({ ...theme, palette: p.id, accent: null })}
                style={{ background: p.dark ? `linear-gradient(135deg, ${p.bg} 50%, ${paletteOf(p.dark).bg} 50%)` : p.bg }}
              >
                <i style={{ background: p.accent }} />
              </button>
            ))}
          </div>
          <p className={styles.now}>{paletteOf(theme.palette).name}</p>
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Fonts</legend>
          <div className={styles.chips}>
            {PAIRINGS.map((f) => (
              <button key={f.id} type="button" aria-pressed={theme.fonts === f.id} onClick={() => setTheme({ ...theme, fonts: f.id })} style={{ fontFamily: f.display }}>
                {f.name}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Buttons</legend>
          <div className={styles.chips}>
            {SHAPES.map((sh) => (
              <button key={sh.id} type="button" aria-pressed={theme.buttons === sh.id} onClick={() => setTheme({ ...theme, buttons: sh.id })} style={{ borderRadius: sh.btn }}>
                {sh.name}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Sections</legend>
          <p className={styles.help}>Pick a part of the page to change its layout.</p>
          <div className={styles.list}>
            {sections.map((s) => (
              <button key={s.id} type="button" aria-pressed={s.id === selId} onClick={() => pick(s.id)}>
                {sectionName(s, SECTION_DEFS)}
              </button>
            ))}
          </div>
          {sel &&
            layoutControls(SECTION_DEFS[sel.type]).map((c) => (
              <div key={`${sel.id}-${c.key}`} className={styles.control} role="group" aria-label={c.label}>
                <span className={styles.controlLabel}>{c.label}</span>
                <div className={styles.segments}>
                  {c.options.map((o) => (
                    <button key={o.value} type="button" aria-pressed={(sel.layout[c.key] ?? c.fallback) === o.value} onClick={() => setLayout(sel.id, c.key, o.value)}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </fieldset>

        <button type="button" className={styles.reset} onClick={reset} disabled={!changed}>
          <ArrowCounterClockwise size={15} aria-hidden="true" /> Reset
        </button>
      </aside>
    </>
  );
}
