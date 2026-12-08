'use client';

import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, DotsSixVertical, Plus, X } from '@phosphor-icons/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MAX_FOOTER_LINKS, MAX_HEADER_LINKS, MAX_TAGLINE, type MenuLink, type SiteMenus } from '@/lib/site-menus';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './MenusForm.module.css';

function LinkRows({ legend, links, max, pages, onChange }: { legend: string; links: MenuLink[]; max: number; pages: { href: string; label: string }[]; onChange: (l: MenuLink[]) => void }) {
  const id = useId();
  const set = (i: number, patch: Partial<MenuLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= links.length) return;
    const next = [...links];
    const [l] = next.splice(from, 1);
    next.splice(to, 0, l);
    onChange(next);
  };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  // Places are the ids: they only change when a drag ends.
  const ids = links.map((_, i) => `l${i}`);
  return (
    <fieldset className={styles.rows}>
      <legend className={ui.label}>{legend}</legend>
      <datalist id={`${id}-pages`}>
        {pages.map((p) => (
          <option key={p.href} value={p.href}>{p.label}</option>
        ))}
      </datalist>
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
              <input id={`${id}-l${i}`} className={ui.input} value={l.label} maxLength={30} placeholder="Words" onChange={(e) => set(i, { label: e.target.value })} />
              <label className="sr-only" htmlFor={`${id}-h${i}`}>Link {i + 1} goes to</label>
              <input
                id={`${id}-h${i}`}
                className={ui.input}
                value={l.href}
                list={`${id}-pages`}
                placeholder="/page"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => {
                  const href = e.target.value;
                  const page = pages.find((p) => p.href === href);
                  set(i, { href, ...(page && !l.label ? { label: page.label } : {}) });
                }}
              />
              <div className={styles.tools}>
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
    <div ref={setNodeRef} className={styles.row} data-dragging={isDragging || undefined} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button type="button" className={styles.grip} {...attributes} {...listeners} aria-label={`Drag to move link ${n}. Use space, then the arrow keys.`}>
        <DotsSixVertical size={18} weight="bold" />
      </button>
      {children}
    </div>
  );
}

/** The header menu, the footer's own column and its line under the logo. Saved at once, for every page.
 *  `compact`: the narrow layout of the page editor's Menus panel. */
export default function MenusForm({ menus, pages, compact, onSaved }: { menus: SiteMenus; pages: { href: string; label: string }[]; compact?: boolean; onSaved?: (saved: SiteMenus) => void }) {
  const [header, setHeader] = useState(menus.header);
  const [heading, setHeading] = useState(menus.footer.heading);
  const [footer, setFooter] = useState(menus.footer.items);
  const [tagline, setTagline] = useState(menus.footer.tagline);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/site-menus', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ header, footer: { heading, items: footer, tagline } }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    const ok = res.ok && json.success;
    setMsg(ok ? { tone: 'ok', text: 'Saved. Every page shows the new menus within a minute.' } : { tone: 'error', text: json.error || 'Could not save' });
    if (ok) onSaved?.({ header, footer: { heading, items: footer, tagline } });
  }

  return (
    <form className={compact ? styles.compact : ui.section} onSubmit={save} noValidate aria-labelledby="mn-title">
      <h2 id="mn-title" className={ui.sectionTitle}>Header and footer menus</h2>
      <p className={ui.sectionHelp}>
        {compact ? (
          <>Menus save on their own and change every page at once; they are not part of this page&rsquo;s draft.</>
        ) : (
          <>
            Drag the links into the order you want (or drag the header menu on any page in its editor). Pick a page from the list in the link box,
            or type an address. The footer&rsquo;s Shop and Policies columns always stay.
          </>
        )}
      </p>
      <LinkRows legend="Header menu" links={header} max={MAX_HEADER_LINKS} pages={pages} onChange={setHeader} />
      <div className={ui.field}>
        <label htmlFor="mn-heading" className={ui.label}>Footer column heading</label>
        <input id="mn-heading" className={ui.input} value={heading} maxLength={30} onChange={(e) => setHeading(e.target.value)} />
      </div>
      <LinkRows legend="Footer column links" links={footer} max={MAX_FOOTER_LINKS} pages={pages} onChange={setFooter} />
      <div className={ui.field}>
        <label htmlFor="mn-tagline" className={ui.label}>Footer line</label>
        <textarea id="mn-tagline" className={ui.textarea} rows={2} value={tagline} maxLength={MAX_TAGLINE} onChange={(e) => setTagline(e.target.value)} />
        <p className={ui.help}>The sentence under the logo at the bottom of every page. Leave it empty to show only the logo.</p>
      </div>
      <div className={styles.save}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="submit" className={ui.primary} disabled={busy}>Save menus</button>
      </div>
    </form>
  );
}
