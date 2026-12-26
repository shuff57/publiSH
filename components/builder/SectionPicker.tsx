'use client';

// "Add a section" in the page editor: the kinds of section that can go on this page, each with a plain name, in one
// list that scrolls. A kind with ready-made designs opens to pictures of them, drawn in the site's own style; the rest
// are added with one tap. With a mouse, anything that adds can also be dragged onto the page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft, MagnifyingGlass } from '@phosphor-icons/react';
import { newSection } from '@/lib/builder/ops';
import type { Section, SectionDef, SectionDefs } from '@/lib/builder/types';
import { goodNext, splitTiles } from './add-order';
import { SectionThumb } from './TemplateThumb';
import { ShotPicture, useShots } from './DesignShots';
import css from './DesignerPanels.module.css';

export interface PickerTile {
  /** A section type, "type:starter", or "shared:<id>". */
  key: string;
  /** A shared section's kind (its key is only its id). */
  type?: string;
  label: string;
  alias?: string;
  description: string;
  /** Only one may be on a page, and it is there already. */
  full: boolean;
}

const EXPERT = ['feedList', 'htmlBlock'];
const SEARCH_PICTURES = 8;

/** A search result: `kind` is its kind's name, `under` that name shown below a design's own. */
type Found = PickerTile & { kind: string; under?: string; plainName?: string };

/** A kind with more than one way to start it: it opens to their pictures. */
const hasDesigns = (def: SectionDef | undefined) => !!(def?.designs?.more.length || def?.starters?.length);

/** The ready-made starts of a kind, as tiles: its own plain one (when there is something to see), then the others. */
export function designsOf(def: SectionDef, kind: PickerTile): (PickerTile & { plainName?: string })[] {
  const plain = !def.designs || def.designs.plain;
  return [
    ...(plain ? [{ ...kind, plainName: def.designs?.plain ?? kind.label }] : []),
    ...[...(def.starters ?? []), ...(def.designs?.more ?? [])].map((d) => ({ key: `${def.type}:${d.id}`, label: d.label, description: d.description, full: kind.full })),
  ];
}

/** Search finds things to add, never kinds: every design, by its own name or its kind's, best match first. */
export function findTiles(tiles: PickerTile[], defs: SectionDefs, search: string): Found[] {
  const found = tiles.flatMap((t): Found[] => hasDesigns(defs[t.key])
    ? designsOf(defs[t.key], t).map((d) => ({ ...d, kind: t.label, alias: t.alias, under: d.plainName ? undefined : t.label }))
    : [{ ...t, kind: '' }]);
  // A name that starts with the word, then a name (or kind) that has it, then the description.
  const rank = (t: Found) => {
    const name = `${t.label} ${t.alias ?? ''}`.toLowerCase();
    return name.startsWith(search) ? 0 : name.includes(search) || t.kind.toLowerCase().includes(search) ? 1 : t.description.toLowerCase().includes(search) ? 2 : 3;
  };
  return found.filter((t) => rank(t) < 3).sort((x, y) => rank(x) - rank(y));
}

export default function SectionPicker({ defs, has, content, shop, shared, where, dragging, canvasUrl, lookCss, onAdd, onDragStart }: {
  defs: SectionDefs;
  /** The editor's preview page, and the draft's colours and fonts as CSS: the designs' pictures are drawn with them. */
  canvasUrl: string;
  lookCss: () => string;
  /** The kinds of part the page has already. */
  has: string[];
  content: PickerTile[];
  shop: PickerTile[];
  shared: PickerTile[];
  /** Where a new section goes, in words ("After Opening hours"). */
  where: string;
  dragging?: string;
  onAdd: (key: string) => void;
  onDragStart: (e: React.PointerEvent<HTMLButtonElement>, key: string, label: string) => void;
}) {
  const [query, setQuery] = useState('');
  /** The kind whose designs are shown. */
  const [open, setOpen] = useState<string | null>(null);
  const search = query.trim().toLowerCase();
  // A kind's other starts ("features:people") are among its designs, not kinds of their own.
  const kinds = content.filter((t) => !(t.key.includes(':') && hasDesigns(defs[t.key.split(':')[0]])));
  const all = [...kinds, ...shop, ...shared];
  // Held while the panel is open: a list that changes under the pointer is hard to use.
  const [good] = useState(() => goodNext(kinds, has).map((t) => t.key));
  const next = good.flatMap((key) => kinds.find((t) => t.key === key) ?? []);
  const { common, more: rest } = splitTiles(kinds.filter((t) => !good.includes(t.key)));
  // Two kinds need a web address or code from somebody else: last, and said so.
  const expert = rest.filter((t) => EXPERT.includes(t.key));
  const more = rest.filter((t) => !EXPERT.includes(t.key));
  const groups = [
    { name: 'Good to add next', tiles: next },
    { name: 'Words and pictures', tiles: common },
    { name: 'From your shop', tiles: shop },
    { name: 'Used on your other pages', tiles: shared },
    { name: 'Extras', tiles: more },
    { name: 'For web experts', tiles: expert },
  ];
  const opened = open ? all.find((t) => t.key === open) : undefined;
  const designs = opened ? designsOf(defs[opened.key], opened).map((t) => ({ ...t, label: t.plainName ?? t.label, under: undefined })) : [];
  const results = search ? findTiles(groups.flatMap((g) => g.tiles), defs, search) : [];

  // Made once each: a picture and what is added are the same words, photos and layout.
  const [made] = useState(() => new Map<string, Section>());
  const sectionFor = (t: PickerTile) => {
    const [type, starter] = t.key.startsWith('shared:') ? [t.type ?? '', undefined] : t.key.split(':');
    if (!defs[type]) return undefined;
    let s = made.get(t.key);
    if (!s) made.set(t.key, (s = { ...newSection(defs[type], starter), id: `shot-${t.key.replace(/[^\w-]/g, '-')}` }));
    return s;
  };
  // A search for a letter or two matches nearly everything: only the first results get pictures, so typing stays quick.
  const inPictures: PickerTile[] = search ? results.filter((t) => !t.key.startsWith('shared:') && hasDesigns(defs[t.key.split(':')[0]])).slice(0, SEARCH_PICTURES) : designs;
  const { shots, frame } = useShots(canvasUrl, inPictures.flatMap((t) => sectionFor(t) ?? []), lookCss);
  // Drawn once: a new section's own starting words and photos give a kind its small drawing.
  const drawings = useMemo(() => {
    const m = new Map<string, React.ReactNode>();
    for (const t of [...content, ...shop, ...shared]) {
      const [type, starter] = t.key.startsWith('shared:') ? [t.type ?? '', undefined] : t.key.split(':');
      const def = defs[type];
      if (!def) continue;
      // A kind that starts empty (photos) is drawn as its first design.
      m.set(t.key, <SectionThumb section={newSection(def, starter ?? (def.designs && !def.designs.plain ? def.designs.more[0]?.id : undefined))} />);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the kinds offered do not change while the panel is open
  }, [defs]);

  // The keyboard goes into the designs when a kind opens, and back to that kind on the way out.
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLElement>(null);
  const from = useRef<string | null>(null);
  useEffect(() => {
    if (open) {
      from.current = open;
      // The panel starts over at its top, so the way back is in view.
      list.current?.parentElement?.scrollTo?.(0, 0);
      heading.current?.focus({ preventScroll: true });
    } else if (from.current) {
      list.current?.querySelector<HTMLButtonElement>(`[data-kind="${from.current}"]`)?.focus();
      from.current = null;
    }
  }, [open]);

  /** A tile that adds: a picture of it (its drawing until that is ready, or for kinds with no designs) and its name. */
  const addTile = (t: PickerTile & { under?: string }, picture: boolean) => {
    const shot = picture ? shots[sectionFor(t)?.id ?? ''] : undefined;
    const kind = t.key.startsWith('shared:') ? t.key : t.key.split(':')[0];
    return (
      <li key={t.key}>
        <button type="button" className={css.tile} disabled={t.full} title={t.full ? 'Already on this page' : t.description}
          data-add={t.key} data-dragging={dragging === t.key || undefined}
          onClick={() => onAdd(t.key)} onPointerDown={(e) => onDragStart(e, t.key, t.label)}>
          {shot ? <ShotPicture shot={shot} /> : drawings.get(t.key) ?? drawings.get(kind)}
          <strong>{t.label}</strong>
          {t.under && <small>{t.under}</small>}
          {t.full && <small>Already on this page</small>}
        </button>
      </li>
    );
  };
  const kindTile = (t: PickerTile) => {
    if (t.key.startsWith('shared:') || !hasDesigns(defs[t.key])) return addTile(t, false);
    const count = designsOf(defs[t.key], t).length;
    return (
      <li key={t.key}>
        <button type="button" className={css.tile} disabled={t.full} title={t.full ? 'Already on this page' : t.description}
          data-kind={t.key} onClick={() => setOpen(t.key)}>
          {drawings.get(t.key)}
          <strong>{t.label}</strong>
          <small>{t.full ? 'Already on this page' : `${count} designs`}</small>
        </button>
      </li>
    );
  };

  return (
    <section ref={list} className={css.picker} aria-label="Add a part" onKeyDown={(e) => {
      // A drag that Escape has just called off (Editor.tsx) keeps the designs open.
      if (e.key !== 'Escape' || e.defaultPrevented || !opened || search) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(null);
    }}>
      <p className={css.where}>{where}</p>
      <label className={css.search}>
        <MagnifyingGlass size={18} aria-hidden="true" />
        <span className="sr-only">Search things to add</span>
        <input type="search" placeholder="Search, like photo or map" value={query} onChange={(e) => { setQuery(e.target.value); from.current = null; setOpen(null); }} />
      </label>
      {frame}
      {search ? (
        results.length ? <ul className={css.designs}>{results.map((t) => addTile(t, inPictures.includes(t)))}</ul>
          : <p role="status" className={css.help}>Nothing by that name. Try another word.</p>
      ) : opened ? (
        <div className={css.pickerGroup}>
          <button type="button" className={css.back} onClick={() => setOpen(null)}><CaretLeft size={18} weight="bold" aria-hidden="true" /> All kinds</button>
          <h3 ref={heading} tabIndex={-1}>{opened.label}: pick a design</h3>
          <ul className={css.designs}>{designs.map((t) => addTile(t, true))}</ul>
        </div>
      ) : groups.filter((g) => g.tiles.length).map((g) => (
        <div key={g.name} className={css.pickerGroup}>
          <h3>{g.name}</h3>
          <ul className={css.tiles}>{g.tiles.map(kindTile)}</ul>
        </div>
      ))}
    </section>
  );
}
