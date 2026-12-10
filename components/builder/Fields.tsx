'use client';

import { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, DotsSixVertical, LinkSimple, MagnifyingGlass, MapPin, Plus, TextB, TextItalic, X } from '@phosphor-icons/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { focusKey, type FieldDef, type FieldValue, type LinkValue, type ListItem } from '@/lib/builder/types';
import { findPlace, formatPin, parsePin, type Place } from '@/lib/map';
import { formatArea, NEW_AREA, parseArea, type Area } from '@/lib/builder/area';
import FocusPicker from './FocusPicker';
import styles from './Editor.module.css';

export interface ImageFieldProps {
  value: string;
  onChange: (url: string) => void;
  /** A name for the upload folder. */
  folder: string;
  /** A photo picked with the description it already has (the site's photo library). */
  onPick?: (url: string, alt: string) => void;
}

export interface FieldEnv {
  ImageField: React.ComponentType<ImageFieldProps>;
  /** Pages offered in link fields (shown as suggestions; any safe link may be typed). */
  linkSuggestions: { href: string; label: string }[];
  folder: string;
}

function emptyValue(f: FieldDef): string | boolean | LinkValue {
  if (f.kind === 'toggle') return false;
  if (f.kind === 'link') return { label: '', href: '' };
  if (f.kind === 'select') return f.options[0].value;
  return '';
}

export function emptyItem(f: Extract<FieldDef, { kind: 'list' }>): ListItem {
  return Object.fromEntries(f.fields.map((sub) => [sub.key, emptyValue(sub)]));
}

/** Wraps the selected words of a textarea in marks (**bold**, *italic*, [link](url)). */
function RichTools({ area, onChange }: { area: React.RefObject<HTMLTextAreaElement | null>; onChange: (v: string) => void }) {
  function wrap(before: string, after: string, fallback: string) {
    const el = area.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const picked = value.slice(a, b) || fallback;
    const next = value.slice(0, a) + before + picked + after + value.slice(b);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + before.length, a + before.length + picked.length);
    });
  }
  function link() {
    const href = window.prompt('Link to (a page here starts with /, another site with https://)', '/');
    if (href) wrap('[', `](${href.trim()})`, 'link words');
  }
  return (
    <div className={styles.richTools} role="toolbar" aria-label="Text style">
      <button type="button" className={styles.toolBtn} onClick={() => wrap('**', '**', 'bold words')} aria-label="Bold">
        <TextB size={16} weight="bold" />
      </button>
      <button type="button" className={styles.toolBtn} onClick={() => wrap('*', '*', 'italic words')} aria-label="Italic">
        <TextItalic size={16} />
      </button>
      <button type="button" className={styles.toolBtn} onClick={link} aria-label="Link">
        <LinkSimple size={16} />
      </button>
    </div>
  );
}

/** Photo fields also take the photo's focus point (stored next to it, see focusKey). */
export function Field({ def, value, onChange, env, focus, onFocus, onPick }: { def: FieldDef; value: FieldValue | undefined; onChange: (v: FieldValue) => void; env: FieldEnv; focus?: FieldValue; onFocus?: (v: string) => void; onPick?: (url: string, alt: string) => void }) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const help = def.help ? <p className={styles.help}>{def.help}</p> : null;
  const str = typeof value === 'string' ? value : '';

  switch (def.kind) {
    case 'text':
      return (
        <div className={styles.field}>
          <label htmlFor={id} className={styles.label}>{def.label}</label>
          <input id={id} className={styles.input} value={str} maxLength={def.max} placeholder={def.placeholder} onChange={(e) => onChange(e.target.value)} />
          {help}
        </div>
      );
    case 'textarea':
      return (
        <div className={styles.field}>
          <label htmlFor={id} className={styles.label}>{def.label}</label>
          <textarea id={id} className={styles.textarea} rows={3} value={str} maxLength={def.max} placeholder={def.placeholder} onChange={(e) => onChange(e.target.value)} />
          {help}
        </div>
      );
    case 'rich':
      return (
        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label htmlFor={id} className={styles.label}>{def.label}</label>
            <RichTools area={area} onChange={onChange} />
          </div>
          <textarea ref={area} id={id} className={`${styles.textarea} ${styles.tall}`} rows={6} value={str} maxLength={def.max} onChange={(e) => onChange(e.target.value)} />
          {help}
        </div>
      );
    case 'image':
      return (
        <div className={styles.field}>
          <span className={styles.label}>{def.label}</span>
          <env.ImageField value={str} onChange={onChange} folder={env.folder} onPick={onPick} />
          {help}
          {str && onFocus && <FocusPicker src={str} value={typeof focus === 'string' ? focus : ''} onChange={onFocus} label={def.label} />}
        </div>
      );
    case 'link': {
      const v = (value as LinkValue | undefined) ?? { label: '', href: '' };
      const listId = `${id}-pages`;
      return (
        <fieldset className={styles.linkField}>
          <legend className={styles.label}>{def.label}</legend>
          <div className={styles.two}>
            <div className={styles.field}>
              <label htmlFor={`${id}-l`} className={styles.subLabel}>Words</label>
              <input id={`${id}-l`} className={styles.input} value={v.label} maxLength={40} onChange={(e) => onChange({ ...v, label: e.target.value })} />
            </div>
            <div className={styles.field}>
              <label htmlFor={`${id}-h`} className={styles.subLabel}>Goes to</label>
              <input id={`${id}-h`} className={styles.input} value={v.href} list={listId} placeholder="/custom" inputMode="url" autoCapitalize="none" spellCheck={false} onChange={(e) => onChange({ ...v, href: e.target.value })} />
              <datalist id={listId}>
                {env.linkSuggestions.map((s) => (
                  <option key={s.href} value={s.href}>{s.label}</option>
                ))}
              </datalist>
            </div>
          </div>
          <p className={styles.help}>Leave the words empty to hide it.</p>
        </fieldset>
      );
    }
    case 'toggle':
      return (
        <label className={styles.toggle}>
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          <span>{def.label}</span>
        </label>
      );
    case 'select':
      return <Segmented label={def.label} value={str || def.options[0].value} options={def.options} onChange={onChange} />;
    case 'list':
      return <ListField def={def} value={value} env={env} onChange={onChange} />;
    case 'geo':
      return <GeoField label={def.label} help={def.help} value={str} onChange={onChange} />;
    case 'area':
      return <AreaField label={def.label} help={def.help} value={str} onChange={onChange} />;
  }
}

export function Segmented({ label, value, options, onChange, help }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; help?: string }) {
  const name = useId();
  return (
    <fieldset className={styles.segField}>
      <legend className={styles.label}>{label}</legend>
      <div className={styles.segmented}>
        {options.map((o) => (
          <label key={o.value} className={styles.segment}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {help && <p className={styles.help}>{help}</p>}
    </fieldset>
  );
}

// ── A list of items (columns, photos, questions): drag the grip, or use the arrows ─────────────

function ListField({ def, value, env, onChange }: { def: Extract<FieldDef, { kind: 'list' }>; value: unknown; env: FieldEnv; onChange: (v: FieldValue) => void }) {
  const dndId = useId();
  const items = Array.isArray(value) ? (value as ListItem[]) : [];
  const set = (next: ListItem[]) => onChange(next);
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    set(next);
  };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  // Places are the ids: they only change when a drag ends.
  const ids = items.map((_, i) => `i${i}`);
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    move(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
  };
  const name = def.itemLabel.toLowerCase();
  return (
    <div className={styles.list}>
      <span className={styles.label}>{def.label}</span>
      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {items.map((item, i) => (
            <ListItemCard key={ids[i]} id={ids[i]} title={`${def.itemLabel} ${i + 1}`} name={`${name} ${i + 1}`}>
              <div className={styles.itemTools}>
                <button type="button" className={styles.iconBtn} onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${name} ${i + 1} up`}><ArrowUp size={15} /></button>
                <button type="button" className={styles.iconBtn} onClick={() => move(i, i + 1)} disabled={i === items.length - 1} aria-label={`Move ${name} ${i + 1} down`}><ArrowDown size={15} /></button>
                <button type="button" className={styles.iconBtn} onClick={() => set(items.filter((_, j) => j !== i))} disabled={items.length <= def.min} aria-label={`Remove ${name} ${i + 1}`}><X size={15} /></button>
              </div>
              {def.fields.map((sub) => (
                <Field
                  key={sub.key}
                  def={sub}
                  value={item[sub.key] as FieldValue}
                  env={env}
                  // A new photo starts centred again.
                  onChange={(v) => set(items.map((it, j) => (j === i ? { ...it, [sub.key]: v as string, ...(sub.kind === 'image' ? { [focusKey(sub.key)]: '' } : {}) } : it)))}
                  focus={item[focusKey(sub.key)] as FieldValue}
                  onFocus={(v) => set(items.map((it, j) => (j === i ? { ...it, [focusKey(sub.key)]: v } : it)))}
                  onPick={sub.kind === 'image' ? (url, alt) => {
                    const altKey = altKeyFor(sub.key, def.fields);
                    set(items.map((it, j) => (j === i ? { ...it, [sub.key]: url, [focusKey(sub.key)]: '', ...(altKey && alt ? { [altKey]: alt } : {}) } : it)));
                  } : undefined}
                />
              ))}
            </ListItemCard>
          ))}
        </SortableContext>
      </DndContext>
      {items.length < def.max && (
        <button type="button" className={styles.secondary} onClick={() => set([...items, emptyItem(def)])}>
          <Plus size={14} aria-hidden="true" /> Add {name}
        </button>
      )}
    </div>
  );
}

function ListItemCard({ id, title, name, children }: { id: string; title: string; name: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <fieldset ref={setNodeRef} className={styles.item} data-dragging={isDragging || undefined} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <legend className={styles.itemHead}>
        <span>{title}</span>
      </legend>
      <button type="button" className={`${styles.grip} ${styles.itemGrip}`} {...attributes} {...listeners} aria-label={`Drag to move ${name}. Use space, then the arrow keys.`}>
        <DotsSixVertical size={16} weight="bold" />
      </button>
      {children}
    </fieldset>
  );
}

// ── A spot's place on a Scene picture: a box in percent, and its phone pin ─────────────────────

const AREA_PARTS: { key: keyof Area; label: string; hint: string }[] = [
  { key: 'x', label: 'Left', hint: 'From the left edge of the picture' },
  { key: 'y', label: 'Top', hint: 'From the top edge of the picture' },
  { key: 'w', label: 'Width', hint: 'How wide the spot is' },
  { key: 'h', label: 'Height', hint: 'How tall the spot is' },
  { key: 'px', label: 'Pin across', hint: 'Where the phone pin sits, across the spot' },
  { key: 'py', label: 'Pin down', hint: 'Where the phone pin sits, down the spot' },
];

function AreaField({ label, help, value, onChange }: { label: string; help?: string; value: string; onChange: (v: FieldValue) => void }) {
  const id = useId();
  const a = parseArea(value) ?? (parseArea(NEW_AREA) as Area);
  // Typed numbers are kept as typed; the validator fits the box inside the picture when the page is saved.
  const set = (key: keyof Area, raw: string) => {
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n)) return;
    onChange(formatArea({ ...a, [key]: Math.min(100, Math.max(0, n)) }));
  };
  return (
    <fieldset className={styles.linkField}>
      <legend className={styles.label}>{label}</legend>
      <div className={styles.areaGrid}>
        {AREA_PARTS.map((p) => (
          <div key={p.key} className={styles.field}>
            <label htmlFor={`${id}-${p.key}`} className={styles.subLabel} title={p.hint}>{p.label} %</label>
            <input id={`${id}-${p.key}`} className={styles.input} type="number" inputMode="decimal" min={0} max={100} step={0.5} value={a[p.key]} onChange={(e) => set(p.key, e.target.value)} />
          </div>
        ))}
      </div>
      {help && <p className={styles.help}>{help}</p>}
    </fieldset>
  );
}

// ── A place on a map: search for it, then fine-tune by dragging the pin on the page ────────────

function GeoField({ label, help, value, onChange }: { label: string; help?: string; value: string; onChange: (v: FieldValue) => void }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pin = parsePin(value);
  async function search(e?: React.FormEvent | React.MouseEvent) {
    e?.preventDefault();
    if (!q.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await findPlace(q);
      setResults(r);
      if (!r.length) setError('Nothing found. Try the street address with the town.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The map search is not answering.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.field}>
      <label htmlFor={`${id}-q`} className={styles.label}>{label}</label>
      <div className={styles.geoSearch}>
        <input
          id={`${id}-q`}
          className={styles.input}
          value={q}
          placeholder="Street address, town"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') search(e as unknown as React.FormEvent);
          }}
        />
        <button type="button" className={styles.secondary} onClick={search} disabled={busy || !q.trim()}>
          <MagnifyingGlass size={14} aria-hidden="true" /> {busy ? 'Finding…' : 'Find'}
        </button>
      </div>
      {error && <p className={styles.help} role="alert">{error}</p>}
      {results && results.length > 0 && (
        <ul className={styles.geoResults} aria-label="Places found">
          {results.map((r) => (
            <li key={`${r.pin.lat},${r.pin.lng}`}>
              <button
                type="button"
                onClick={() => {
                  onChange(formatPin(r.pin));
                  setResults(null);
                }}
              >
                <MapPin size={14} aria-hidden="true" /> {r.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.help}>
        {pin ? (
          <>
            Pinned at {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}. Drag the pin on the page to move it, or zoom the map there.{' '}
            <button type="button" className={styles.inlineLink} onClick={() => onChange('')}>Remove the pin</button>
          </>
        ) : (
          (help ?? 'Search, then pick the right place from the list.')
        )}
      </p>
      <p className={styles.help}>Place search: Photon, with OpenStreetMap data.</p>
    </div>
  );
}

/** The description field that goes with a photo field: `<key>Alt`, or `alt` next to a list's `image`. */
export function altKeyFor(key: string, fields: readonly FieldDef[]): string | null {
  if (fields.some((f) => f.key === `${key}Alt`)) return `${key}Alt`;
  if (key === 'image' && fields.some((f) => f.key === 'alt')) return 'alt';
  return null;
}
