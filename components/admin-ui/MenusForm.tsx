'use client';

import { useEffect, useId, useLayoutEffect, useState } from 'react';
import { ArrowDown, ArrowUp, DotsSixVertical, Plus, X } from '@phosphor-icons/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { headerCounts, LINK_SHOW, LOGO_HEIGHT, MAX_FIELD_LABEL, MAX_FIELD_VALUE, MAX_FOOTER_LINKS, MAX_FOOTER_NOTE, MAX_HEADER_FIELDS, MAX_HEADER_LINKS, MAX_HEADER_STORED, MAX_TAGLINE, type EditableMenus, type HeaderField, type LinkShow, type MenuLink, type SiteMenus } from '@/lib/site-menus';
import LinkField from '@/components/builder/LinkField';
import type { LinkKind } from '@/components/builder/link-target';
import Choices from './Choices';
import PhotoPicker from './PhotoPicker';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './MenusForm.module.css';

/** A menu is on every page, so there is no "section on this page" to offer; everything else is. */
export const MENU_LINK_KINDS: readonly LinkKind[] = ['page', 'phone', 'email', 'web'];

/** The link without one of its choices (unticking Button, or back to Every page). */
function without(l: MenuLink, k: 'button' | 'show'): MenuLink {
  const rest = { ...l };
  delete rest[k];
  return rest;
}

type LinkOptions = {
  legend: string;
  links: MenuLink[];
  max: number;
  pages: { href: string; label: string }[];
  onChange: (links: MenuLink[]) => void;
  buttons?: boolean;
};

function HeaderCounts({ links }: { links: MenuLink[] }) {
  const shown = headerCounts(links);
  const over = shown.home > MAX_HEADER_LINKS || shown.others > MAX_HEADER_LINKS;
  return (
    <p className={ui.help} role={over ? 'alert' : undefined}>
      The home page shows {shown.home} of {MAX_HEADER_LINKS}. Other pages show {shown.others} of {MAX_HEADER_LINKS}.
      {over ? ' Set some links to show on fewer pages, or take one out.' : ''}
    </p>
  );
}

/** Start with one named link. Keep bulk editing and drag handles available on request. */
function SimpleLinks({ legend, links, max, pages, onChange, buttons }: LinkOptions) {
  const [reorder, setReorder] = useState(false);
  const [index, select] = useState<number | null>(null);
  const [manual, setManual] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [draft, edit] = useState<MenuLink>({ label: '', href: '' });
  type PartialLink = { index: number; manual: boolean; choosing: boolean; draft: MenuLink; base: string };
  const [recovery, setRecovery] = useState<PartialLink | null>(null);
  const [checkedRecovery, setCheckedRecovery] = useState(false);
  const backupKey = `publish:site-menu-link:${legend}`;
  /* eslint-disable react-hooks/set-state-in-effect -- session storage is available only after hydration */
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(backupKey);
      const data = raw ? JSON.parse(raw) as PartialLink : null;
      if (data && typeof data.base === 'string' && Number.isInteger(data.index) && data.index >= 0 && data.draft && typeof data.draft.label === 'string' && typeof data.draft.href === 'string') setRecovery(data);
    } catch { /* This browser may block session storage. */ }
    setCheckedRecovery(true);
  }, [backupKey]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useLayoutEffect(() => {
    if (!checkedRecovery || recovery) return;
    try {
      if (index === null) sessionStorage.removeItem(backupKey);
      else sessionStorage.setItem(backupKey, JSON.stringify({ index, manual, choosing, draft, base: JSON.stringify(links) }));
    } catch { /* Edits remain in this tab while it is open. */ }
  }, [backupKey, checkedRecovery, recovery, index, manual, choosing, draft, links]);
  const start = (i: number) => {
    select(i);
    edit(links[i] ?? { label: '', href: '' });
    setManual(!pages.some((p) => p.href === links[i]?.href));
    setChoosing(!links[i]);
  };
  if (reorder)
    return (
      <>
        <button type="button" className={ui.primary} onClick={() => setReorder(false)}>
          Done
        </button>
        <LinkRows {...{ legend, links, max, pages, onChange, buttons }} />
      </>
    );
  if (index === null)
    return (
      <>
        {recovery ? <div className={styles.rows} data-editing-link="">
          <p role="status">{recovery.base === JSON.stringify(links) ? 'You have an unfinished link in this tab.' : 'These links changed since your unfinished edit. Start it again to avoid replacing another link.'}</p>
          {recovery.base === JSON.stringify(links) && <button type="button" className={ui.secondary} onClick={() => {
            select(Math.min(recovery.index, links.length));
            edit(recovery.draft);
            setManual(!!recovery.manual);
            setChoosing(!!recovery.choosing);
            setRecovery(null);
          }}>Restore unfinished link</button>}
          <button type="button" className={ui.ghost} onClick={() => setRecovery(null)}>Discard unfinished link</button>
        </div> : <>
        <Choices noun="links" labels={links.map((l) => l.label)}>
          {links.map((link, i) => (
            <button type="button" className={ui.secondary} key={i} onClick={() => start(i)}>
              {link.label}
            </button>
          ))}
        </Choices>
        {links.length === max && <p className={ui.help}>That is the most this menu can hold ({max}).</p>}
        {links.length < max && (
          <button type="button" className={ui.primary} onClick={() => start(links.length)}>
            Add a link
          </button>
        )}
        {links.length > 0 && (
          <button type="button" className={ui.secondary} onClick={() => setReorder(true)}>
            Edit all links
          </button>
        )}
        </>}
      </>
    );
  const target = !manual && pages.find((p) => p.href === draft.href);
  if (choosing)
    return (
      <div className={styles.rows} data-editing-link="">
        <strong>Which page should this link open?</strong>
        <Choices noun="pages" labels={pages.map((p) => p.label)}>
          {pages.map((p) => (
            <button
              key={p.href}
              type="button"
              className={ui.secondary}
              onClick={() => {
                setManual(false);
                edit({ ...draft, href: p.href, label: draft.label || p.label.slice(0, 30) });
                setChoosing(false);
              }}
            >
              {p.label}
            </button>
          ))}
        </Choices>
        <button
          type="button"
          className={ui.secondary}
          onClick={() => {
            setManual(true);
            setChoosing(false);
          }}
        >
          Enter a web address
        </button>
        <button type="button" className={ui.ghost} onClick={() => select(null)}>
          Cancel
        </button>
      </div>
    );
  const move = (offset: number) => {
    const next = links.slice();
    if (index < links.length) next.splice(index, 1);
    next.splice(index + offset, 0, draft);
    onChange(next);
    select(null);
  };
  const incomplete = !draft.label.trim() || !draft.href.trim();
  return (
    <fieldset className={styles.rows} data-editing-link="">
      <legend className={ui.label}>{legend}</legend>
      <label className={ui.field}>
        Link text
        <input className={ui.input} maxLength={30} value={draft.label} onChange={(e) => edit({ ...draft, label: e.target.value })} />
      </label>
      {!target && (
        <label className={ui.field}>
          Web address
          <input className={ui.input} value={draft.href} onChange={(e) => edit({ ...draft, href: e.target.value })} />
        </label>
      )}
      <button type="button" className={ui.secondary} onClick={() => setChoosing(true)}>
        {target ? 'Opens ' + target.label + ' · Change' : 'Pick a page'}
      </button>
      {buttons && (
        <label className={ui.field}>
          Show this link on
          <select className={ui.select} value={draft.show ?? ''}
            onChange={e => edit(e.target.value ? { ...draft, show: e.target.value as LinkShow } : without(draft, 'show'))}>
            <option value="">All pages</option>
            {(Object.keys(LINK_SHOW) as LinkShow[]).map(k => <option key={k} value={k}>{LINK_SHOW[k]}</option>)}
          </select>
        </label>
      )}
      {buttons && (
        <label className={ui.toggle}>
          Show as a button
          <span className={ui.switch}>
            <input
              type="checkbox"
              role="switch"
              checked={!!draft.button}
              onChange={(e) => edit(e.target.checked ? { ...draft, button: true } : without(draft, 'button'))}
            />
            <span />
          </span>
        </label>
      )}
      <button type="button" className={ui.primary} disabled={incomplete} onClick={() => move(0)}>
        Done
      </button>
      {index < links.length && (
        <details className={ui.disclosure}>
          <summary>Move or remove</summary>
          <div>
            <button type="button" className={ui.secondary} disabled={incomplete || !index} onClick={() => move(-1)}>
              Move up
            </button>
            <button type="button" className={ui.secondary} disabled={incomplete || index === links.length - 1} onClick={() => move(1)}>
              Move down
            </button>
            <button
              type="button"
              className={ui.danger}
              onClick={() => {
                onChange(links.filter((_, i) => i !== index));
                select(null);
              }}
            >
              Remove link
            </button>
          </div>
        </details>
      )}
      <button type="button" className={ui.ghost} onClick={() => select(null)}>
        Cancel
      </button>
    </fieldset>
  );
}

export function LinkRows({ legend, links, max, pages, onChange, buttons = false }: LinkOptions) {
  const id = useId();
  const set = (i: number, patch: Partial<MenuLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= links.length) return;
    const next = [...links];
    const [l] = next.splice(from, 1);
    next.splice(to, 0, l);
    onChange(next);
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  // Places are the ids: they only change when a drag ends.
  const ids = links.map((_, i) => `l${i}`);
  return (
    <fieldset className={styles.rows}>
      <legend className={ui.label}>{legend}</legend>
      <DndContext
        id={`${id}-dnd`}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={(e: DragEndEvent) => e.over && move(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)))}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {links.map((l, i) => (
            <LinkRow key={ids[i]} sortId={ids[i]} n={i + 1}>
              <label className="sr-only" htmlFor={`${id}-l${i}`}>Link {i + 1} words</label>
              <input id={`${id}-l${i}`} className={`${ui.input} ${styles.words}`} value={l.label} maxLength={30} placeholder="Words" onChange={(e) => set(i, { label: e.target.value })} />
              <div className={styles.pick}>
                <LinkField
                  label={`Link ${i + 1} goes to`}
                  value={l.href}
                  pages={pages}
                  sections={[]}
                  kinds={MENU_LINK_KINDS}
                  emptyNote="Not set yet. Choose where the link goes."
                  onChange={(href) => {
                    // A page picked for a link with no words yet gives it the page's name.
                    const page = pages.find((p) => p.href === href);
                    set(i, { href, ...(page && !l.label ? { label: page.label } : {}) });
                  }}
                />
              </div>
              <div className={styles.tools}>
                {buttons && (
                  <label className={styles.asButton} title="Show this link as a button">
                    <input type="checkbox" checked={!!l.button} onChange={(e) => onChange(links.map((x, j) => (j === i ? (e.target.checked ? { ...x, button: true } : without(x, 'button')) : x)))} />
                    <span>Button</span>
                  </label>
                )}
                {buttons && (
                  <>
                    <label className="sr-only" htmlFor={`${id}-s${i}`}>Link {i + 1} shows on</label>
                    <select
                      id={`${id}-s${i}`}
                      className={`${ui.input} ${styles.showOn}`}
                      value={l.show ?? ''}
                      title="Which pages show this link"
                      onChange={(e) => onChange(links.map((x, j) => (j === i ? (e.target.value ? { ...x, show: e.target.value as LinkShow } : without(x, 'show')) : x)))}
                    >
                      <option value="">All pages</option>
                      {(Object.keys(LINK_SHOW) as LinkShow[]).map((k) => (
                        <option key={k} value={k}>{LINK_SHOW[k]}</option>
                      ))}
                    </select>
                  </>
                )}
                <button type="button" className={ui.iconBtn} onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move link ${i + 1} up`}><ArrowUp size={15} /></button>
                <button type="button" className={ui.iconBtn} onClick={() => move(i, i + 1)} disabled={i === links.length - 1} aria-label={`Move link ${i + 1} down`}><ArrowDown size={15} /></button>
                <button type="button" className={ui.iconBtn} onClick={() => onChange(links.filter((_, j) => j !== i))} aria-label={`Remove link ${i + 1}`}><X size={15} /></button>
              </div>
            </LinkRow>
          ))}
        </SortableContext>
      </DndContext>
      {links.length < max ? (
        <div>
          <button type="button" className={ui.secondary} onClick={() => onChange([...links, { label: '', href: '' }])}>
            <Plus size={14} aria-hidden="true" /> Add a link
          </button>
        </div>
      ) : (
        <p className={ui.help}>That is the most this menu can hold ({max}).</p>
      )}
    </fieldset>
  );
}

function LinkRow({ sortId, n, children }: { sortId: string; n: number; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sortId });
  return (
    <div
      ref={setNodeRef}
      className={styles.row}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button type="button" className={styles.grip} {...attributes} {...listeners} aria-label={`Drag to move link ${n}. Use space, then the arrow keys.`}>
        <DotsSixVertical size={18} weight="bold" />
      </button>
      {children}
    </div>
  );
}

const BACKUP = 'publish:site-menus-draft';

/** The page editor's Publish changed the logo (`after`). Menu edits still waiting in this tab were made on `before`: the new
 *  logo goes into that copy too, so it can still be restored. Not when anything else changed, in another tab. */
export function carryLogo(before: SiteMenus, after: SiteMenus) {
  const logo = after.headerInfo?.logo ?? null;
  const as = (m: SiteMenus, l: typeof logo) => JSON.stringify([m.header, m.footer.heading, m.footer.items, m.footer.tagline, m.footer.note ?? '', m.footer.layout ?? 'columns', l, m.headerInfo?.fields ?? []]);
  const now = as(after, logo);
  // The server tidies the spaces in what was typed, and has its own order of keys; this tab may still have it as typed.
  const plain = (s: string) => JSON.stringify(JSON.parse(s), (_, v: unknown) => (typeof v === 'string' ? v.trim().split(/ +/).join(' ')
    : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
  if (plain(as(before, logo)) !== plain(now)) return;
  try {
    const raw = sessionStorage.getItem(BACKUP);
    const copy = raw ? JSON.parse(raw) as { base?: unknown; snapshot?: unknown } : null;
    if (!copy || copy.base !== as(before, before.headerInfo?.logo ?? null) || typeof copy.snapshot !== 'string') return;
    const edits = JSON.parse(copy.snapshot) as unknown[];
    if (!Array.isArray(edits) || edits.length !== 8) return;
    edits[6] = logo;
    sessionStorage.setItem(BACKUP, JSON.stringify({ base: now, snapshot: JSON.stringify(edits) }));
  } catch { /* This browser may block session storage. */ }
}

/** The header menu, the footer's own column and its line under the logo. Saved at once, for every page.
 *  `compact`: the narrow layout of the page editor's Menus panel. */
export default function MenusForm({
  menus,
  pages,
  compact,
  onSaved,
}: {
  menus: SiteMenus & { revision?: string };
  pages: { href: string; label: string }[];
  compact?: boolean;
  onSaved?: (saved: EditableMenus) => void;
}) {
  const [header, setHeader] = useState(menus.header);
  const [heading, setHeading] = useState(menus.footer.heading);
  const [footer, setFooter] = useState(menus.footer.items);
  const [tagline, setTagline] = useState(menus.footer.tagline);
  const [note, setNote] = useState(menus.footer.note ?? '');
  const [layout, setLayout] = useState<'columns' | 'line'>(menus.footer.layout ?? 'columns');
  const [logo, setLogo] = useState(menus.headerInfo?.logo ?? null);
  const [fields, setFields] = useState<HeaderField[]>(menus.headerInfo?.fields ?? []);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(menus.revision);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const snapshot = JSON.stringify([header, heading, footer, tagline, note, layout, logo, fields]);
  const [saved, setSaved] = useState(snapshot);
  const changed = snapshot !== saved;
  const [recovery, setRecovery] = useState<{ base: string; snapshot: string } | null>(null);
  const [checkedRecovery, setCheckedRecovery] = useState(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(BACKUP);
      const data = raw ? JSON.parse(raw) as { base?: unknown; snapshot?: unknown } : null;
      if (data && typeof data.base === 'string' && typeof data.snapshot === 'string' && data.snapshot !== saved) setRecovery({ base: data.base, snapshot: data.snapshot });
    } catch { /* This browser may block session storage. */ }
    setCheckedRecovery(true);
    // The comparison uses the server version from the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    if (!checkedRecovery || recovery) return;
    try {
      if (changed) sessionStorage.setItem(BACKUP, JSON.stringify({ base: saved, snapshot }));
      else sessionStorage.removeItem(BACKUP);
    } catch { /* Edits remain in this tab while it is open. */ }
  }, [checkedRecovery, recovery, changed, snapshot, saved]);
  function restoreMenus() {
    try {
      if (!recovery || recovery.base !== saved) throw new Error('Menus changed');
      const v: unknown = JSON.parse(recovery.snapshot);
      const links = (x: unknown): x is MenuLink[] => Array.isArray(x) && x.every(l => l && typeof l.label === 'string' && typeof l.href === 'string');
      if (!Array.isArray(v) || v.length !== 8 || !links(v[0]) || typeof v[1] !== 'string' || !links(v[2]) || typeof v[3] !== 'string' || typeof v[4] !== 'string' || !['columns', 'line'].includes(v[5]) || (v[6] !== null && (!v[6] || typeof v[6].src !== 'string' || typeof v[6].height !== 'number')) || !Array.isArray(v[7]) || !v[7].every((f: HeaderField) => f && typeof f.label === 'string' && typeof f.value === 'string')) throw new Error('Invalid backup');
      setHeader(v[0]); setHeading(v[1]); setFooter(v[2]); setTagline(v[3]); setNote(v[4]); setLayout(v[5]); setLogo(v[6]); setFields(v[7]);
      setRecovery(null);
      setMsg({ tone: 'info', text: 'Your unfinished menu edits are back. Review them before saving.' });
    } catch {
      setMsg({ tone: 'error', text: 'This saved copy could not be restored.' });
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const editing = e.currentTarget.querySelector('[data-editing-link]');
    if (editing) {
      const group = editing.closest('details');
      if (group) group.open = true;
      editing.scrollIntoView({ block: 'center' });
      setMsg({ tone: 'error', text: 'Finish your link with Done or Cancel first.' });
      return;
    }
    await put();
  }

  async function put() {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const info = logo || fields.some((f) => f.label || f.value) ? { logo, fields: fields.filter((f) => f.label || f.value) } : undefined;
    const next: SiteMenus = {
      header,
      ...(info ? { headerInfo: info } : {}),
      footer: { heading, items: footer, tagline, ...(note ? { note } : {}), ...(layout === 'line' ? { layout } : {}) },
    };
    const res = await fetch('/api/admin/site-menus', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...next, revision }),
    }).catch(() => null);
    setBusy(false);
    if (!res) {
      setMsg({ tone: 'error', text: 'Could not connect. Your changes are still here. Try saving again.' });
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { revision?: unknown } };
    if (!res.ok || !json.success || typeof json.data?.revision !== 'string') {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
      return;
    }
    setSaved(snapshot);
    setRevision(json.data.revision);
    onSaved?.({ ...next, revision: json.data.revision });
    setMsg({ tone: 'ok', text: 'Saved. Every page shows the new menus within a minute.' });
  }

  return (
    <form
      data-menu-changes={changed || busy || !!recovery ? true : undefined}
      className={compact ? styles.compact : ui.section}
      onSubmit={save}
      noValidate
      aria-labelledby="mn-title"
    >
      {compact ? (
        <h2 id="mn-title" className={ui.sectionTitle}>
          Header and footer menus
        </h2>
      ) : (
        <h1 id="mn-title" className={ui.title}>
          Header and footer menus
        </h1>
      )}
      <p className={ui.sectionHelp}>Choose what goes at the top and bottom of your site. Saving updates every page within a minute.</p>
      {recovery && <div className={styles.rows}>
        <p role="status">{recovery.base === saved ? 'This tab has unfinished menu edits.' : 'The menus changed since this copy was saved. Start your edits again to keep the newer menus.'}</p>
        {recovery.base === saved && <button type="button" className={ui.secondary} onClick={restoreMenus}>Restore my edits</button>}
        <button type="button" className={ui.ghost} onClick={() => setRecovery(null)}>Discard this copy</button>
      </div>}
      <fieldset disabled={!!recovery} className={styles.recoveryLock}>
      <details className={ui.disclosure} name="site-links">
        <summary>Top links</summary>
        <div>
          <HeaderCounts links={header} />
          <SimpleLinks legend="Header menu" links={header} max={MAX_HEADER_STORED} pages={pages} onChange={setHeader} buttons />
        </div>
      </details>
      <details className={ui.disclosure} name="site-links">
        <summary data-logo-and-notes="">Logo and notes</summary>
        <div>
          <div className={ui.field}>
            <span className={ui.label}>
              Header logo <span className={styles.optional}>optional</span>
            </span>
            <PhotoPicker
              value={logo ? [logo.src] : []}
              onChange={(urls) => setLogo(urls[0] ? { ...logo, src: urls[0], height: logo?.height ?? 32 } : null)}
              folder="header-logo"
              single
            />
            {logo && (
              <label className={styles.inline}>
                Height
                <input
                  type="number"
                  className={ui.input}
                  min={LOGO_HEIGHT.min}
                  max={LOGO_HEIGHT.max}
                  value={logo.height}
                  onChange={(e) => setLogo({ ...logo, height: Number(e.target.value) || 32 })}
                />
                px
              </label>
            )}
            <p className={ui.help}>Shown at the top left of every page in place of the name. A PNG or WebP with a clear background works best.</p>
          </div>
          <fieldset className={styles.rows}>
            <legend className={ui.label}>Header notes <span className={styles.optional}>optional</span></legend>
            {fields.map((f, i) => (
              <div key={i} className={styles.fieldRow}>
                <input className={ui.input} value={f.label} maxLength={MAX_FIELD_LABEL} placeholder="Label, e.g. Date" aria-label={`Note ${i + 1} label`} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <input className={ui.input} value={f.value} maxLength={MAX_FIELD_VALUE} placeholder="Words, e.g. {today}" aria-label={`Note ${i + 1} words`} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                <button type="button" className={ui.iconBtn} onClick={() => setFields(fields.filter((_, j) => j !== i))} aria-label={`Remove note ${i + 1}`}><X size={15} /></button>
                <div className={styles.fieldHref}>
                  <LinkField
                    label={`Note ${i + 1} links to (optional)`}
                    value={f.href ?? ''}
                    pages={pages}
                    sections={[]}
                    kinds={MENU_LINK_KINDS}
                    emptyNote="No link: the note is plain words."
                    // No link leaves the href out altogether, as before.
                    onChange={(href) => setFields(fields.map((x, j) => (j === i ? (href ? { ...x, href } : { label: x.label, value: x.value }) : x)))}
                  />
                </div>
              </div>
            ))}
            {fields.length < MAX_HEADER_FIELDS && (
              <div>
                <button type="button" className={ui.secondary} onClick={() => setFields([...fields, { label: '', value: '' }])}>
                  <Plus size={14} aria-hidden="true" /> Add a note
                </button>
              </div>
            )}
            <p className={ui.help}>Short notes beside the logo, like &ldquo;Name: Left Hand Dev&rdquo;. Write {'{today}'} for the visitor&rsquo;s date or {'{year}'} for the year. Give a note a link, like the home page, and it can be clicked.</p>
          </fieldset>
        </div>
      </details>
      <details className={ui.disclosure} name="site-links">
        <summary>Bottom links and text</summary>
        <div>
          <div className={ui.field}>
            <label htmlFor="mn-heading" className={ui.label}>Footer column heading</label>
            <input id="mn-heading" className={ui.input} value={heading} maxLength={30} onChange={(e) => setHeading(e.target.value)} />
          </div>
          <SimpleLinks legend="Footer column links" links={footer} max={MAX_FOOTER_LINKS} pages={pages} onChange={setFooter} />
          <div className={ui.field}>
            <label htmlFor="mn-tagline" className={ui.label}>
              Footer line
            </label>
            <textarea
              id="mn-tagline"
              className={ui.textarea}
              rows={2}
              value={tagline}
              maxLength={MAX_TAGLINE}
              onChange={(e) => setTagline(e.target.value)}
            />
            <p className={ui.help}>The sentence under the logo at the bottom of every page. Leave it empty to show only the logo.</p>
          </div>
          <div className={ui.field}>
            <label htmlFor="mn-note" className={ui.label}>
              Footer note <span className={styles.optional}>optional</span>
            </label>
            <input id="mn-note" className={ui.input} value={note} maxLength={MAX_FOOTER_NOTE} onChange={(e) => setNote(e.target.value)} />
            <p className={ui.help}>One more short line, like a sign-off.</p>
          </div>
          <fieldset className={styles.rows}>
            <legend className={ui.label}>Footer layout</legend>
            <label className={styles.inline}>
              <input type="radio" name="mn-layout" checked={layout === 'columns'} onChange={() => setLayout('columns')} /> Columns: the logo, the line and
              the links in columns
            </label>
            <label className={styles.inline}>
              <input type="radio" name="mn-layout" checked={layout === 'line'} onChange={() => setLayout('line')} /> One line: the name and year, the note
              and every link in a row
            </label>
          </fieldset>
        </div>
      </details>
      <div className={styles.save}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">
          {changed && !busy && msg?.tone !== 'error' ? 'Save menus to update every page.' : msg?.text}
        </span>
        <button type="submit" className={ui.primary} disabled={busy}>
          Save menus
        </button>
      </div>
      </fieldset>
    </form>
  );
}
