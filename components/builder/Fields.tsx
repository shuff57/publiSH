'use client';
import Choices from '@/components/admin-ui/Choices';

import { Picker } from '@/components/admin-ui/Tasks';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, DotsSixVertical, LinkSimple, MagnifyingGlass, MapPin, Plus, TextB, TextItalic, X } from '@phosphor-icons/react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { fillText, type FactOption, type FillMode } from '@/lib/builder/facts';
import { focusKey, type FieldDef, type FieldValue, type LinkValue, type ListItem } from '@/lib/builder/types';
import { findPlace, formatPin, parsePin, type Place } from '@/lib/map';
import { formatArea, NEW_AREA, parseArea, type Area } from '@/lib/builder/area';
import FocusPicker from './FocusPicker';
import LinkField from './LinkField';
import { applyRichLink, richLinkAt, richLinkProblem, type PageChoice, type SectionChoice } from './link-target';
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
  /** Site facts the words can hold ({phone}; lib/builder/facts.ts), for the Insert menu. */
  facts?: FactOption[];
  /** The sections of the page being edited, by name, with their link names: "A section on this page" in link fields. */
  pageSections?: SectionChoice[];
  onCompareText?: (active: boolean) => void;
}

/** One line for the Insert menu: "Phone: 555 0100", cut short, or "(empty)". */
const factLabel = (f: FactOption) => f.key === 'name' ? 'Public site name' : f.label;

function factLine(f: FactOption) {
  const v = f.value.replace(/\s*\n\s*/g, ' · ');
  return `${factLabel(f)}: ${v ? (v.length > 32 ? `${v.slice(0, 31)}…` : v) : '(empty)'}`;
}

/**
 * Puts {fact} where the cursor was in a text box (an input keeps its cursor after it loses focus).
 */
export function FactPick({
  facts,
  onCompareText,
  initiallyOpen = false,
  mode = 'line',
  box,
  label,
  onChange,
}: {
  facts: FactOption[];
  onCompareText?: FieldEnv['onCompareText'];
  mode?: FillMode;
  initiallyOpen?: boolean;
  box: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  label: string;
  onChange: (v: string) => void;
}) {
  const [full, setFull] = useState('');
  const [open, setOpen] = useState(initiallyOpen);
  const listId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const [replacing, setReplacing] = useState(false);
  // Select-all can happen as the field gains focus, before React observes a selection.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const syncSelection = () => setReplacing(el.selectionStart !== el.selectionEnd);
    syncSelection();
    el.addEventListener('select', syncSelection);
    el.addEventListener('selectionchange', syncSelection);
    el.addEventListener('focus', syncSelection);
    return () => {
      el.removeEventListener('select', syncSelection);
      el.removeEventListener('selectionchange', syncSelection);
      el.removeEventListener('focus', syncSelection);
    };
  }, [box]);
  const [preview, setPreview] = useState<{ next: string; replaced: string; caret: number; detail: FactOption } | null>(null);
  const sample = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = sample.current;
    if (!dialog || !preview) return;
    dialog.showModal();
    onCompareText?.(true);
    return () => {
      dialog.close();
      onCompareText?.(false);
    };
  }, [preview, onCompareText]);

  function choose(key: string) {
    const el = box.current;
    const detail = facts.find(f => f.key === key);
    if (!el || !detail) return;
    const token = `{${key}}`;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = el.value.slice(0, start) + token + el.value.slice(end);
    if (el.maxLength > 0 && next.length > el.maxLength) {
      setFull(`Shorten ${label} to make room for this detail.`);
      return;
    }
    setFull('');
    setOpen(false);
    setPreview({ next, replaced: el.value.slice(start, end), caret: start + token.length, detail });
  }
  if (preview) {
    const { next, replaced, caret, detail } = preview;
    const values = Object.fromEntries(facts.map(f => [f.key, f.value]));
    const cancel = () => {
      sample.current?.close();
      setPreview(null);
      box.current?.focus();
    };
    return (
      <dialog ref={sample} className={styles.dialog + ' ' + styles.factPreview} aria-label={label + ' preview'}
        onCancel={e => { e.preventDefault(); cancel(); }}
        onKeyDown={e => e.stopPropagation()}>
        <strong>{replaced ? 'Replace selected words' : 'Insert at the cursor'}</strong>
        {replaced && <p className={styles.factSample}>Selected text · “{fillText(replaced, values, mode) || replaced}”</p>}
        {!detail.value && <p>This detail stays blank until you fill it in under Site facts.</p>}
        {detail.key === 'name' && <p>This uses your public site name. The business name in setup is for the team.</p>}
        <p>{label} {replaced ? 'after replacement' : 'after insertion'}</p>
        <p className={styles.factSample + ' ' + styles.factResult}>{fillText(next, values, mode) || 'No text'}</p>
        <button type="button" className={styles.primary} onClick={() => {
          setPreview(null);
          onChange(next);
          requestAnimationFrame(() => {
            box.current?.focus();
            box.current?.setSelectionRange(caret, caret);
          });
        }}>{replaced ? 'Replace with ' : 'Insert '}{factLabel(detail).toLowerCase()}</button>
        <button type="button" className={styles.secondary} onClick={cancel}>Cancel</button>
      </dialog>
    );
  }
  return (
    <>
      <button type="button" ref={opener} className={styles.factOpen} aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}>
        {replacing ? 'Replace selected words with business details' : 'Insert my business details'}<span className={styles.srOnly}> into {label}</span>
      </button>
      {open && (
        <ul id={listId} className={styles.factList} aria-label={`My business details for ${label}`} onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
            opener.current?.focus();
          }
        }}>
          {facts.map((f) => (
            <li key={f.key}>
              <button type="button" className={styles.factItem} onClick={() => choose(f.key)}>{factLine(f)}</button>
            </li>
          ))}
        </ul>
      )}
      {full && (
        <span className={styles.factFull} role="alert">
          {full}
        </span>
      )}
    </>
  );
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

/**
 * Wraps the selected words of a textarea in marks (**bold**, *italic*, [link](url)). Link opens a small panel
 * under the toolbar with the same "Goes to" picker as a button: Apply writes [words](href) exactly as the old
 * prompt did, or changes the href of the link the cursor is in; an empty value takes that link off. Escape or
 * Cancel closes it and puts focus back on the Link button.
 */
export function RichTools({ area, onChange, pages, sections, initiallyOpen = false }: { area: React.RefObject<HTMLTextAreaElement | null>; onChange: (v: string) => void; pages: readonly PageChoice[]; sections: readonly SectionChoice[]; initiallyOpen?: boolean }) {
  const panelId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The selection and words when the panel opened: focus is in the picker after that. The words stay editable
  // under the panel, so if they change, Apply uses the textarea's own selection as it is then (kept while blurred).
  const [open, setOpen] = useState<{ a: number; b: number; had: string | null; text: string } | null>(initiallyOpen ? { a: 0, b: 0, had: null, text: '' } : null);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');

  const isOpen = open !== null;
  useEffect(() => {
    // Into the picker when it opens, on the kind that is chosen.
    if (isOpen) panel.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }, [isOpen]);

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
  function openLink() {
    if (open) return close();
    const el = area.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const had = richLinkAt(value, a, b)?.href ?? null;
    setDraft(had ?? '');
    setProblem('');
    setOpen({ a, b, had, text: value });
  }
  function close() {
    setOpen(null);
    setProblem('');
    opener.current?.focus();
  }
  function apply(href = draft) {
    const el = area.current;
    if (!el || !open) return;
    const why = richLinkProblem(href);
    if (why) {
      setProblem(why);
      return;
    }
    const same = el.value === open.text;
    const done = applyRichLink(el.value, same ? open.a : el.selectionStart, same ? open.b : el.selectionEnd, href);
    if (!done) {
      setProblem('Choose where the link goes first, or Cancel.');
      return;
    }
    setOpen(null);
    setProblem('');
    onChange(done.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(done.select[0], done.select[1]);
    });
  }

  return (
    <>
      <div className={styles.richTools} role="toolbar" aria-label="Text style">
        <button type="button" className={styles.toolBtn} onClick={() => wrap('**', '**', 'bold words')} aria-label="Bold" title="Bold">
          <TextB size={16} weight="bold" />
        </button>
        <button type="button" className={styles.toolBtn} onClick={() => wrap('*', '*', 'italic words')} aria-label="Italic" title="Italic">
          <TextItalic size={16} />
        </button>
        <button type="button" ref={opener} className={styles.toolBtn} onClick={openLink} title="Link" aria-label="Link" aria-expanded={!!open} aria-controls={panelId}>
          <LinkSimple size={16} />
        </button>
      </div>
      {open && (
        <div
          id={panelId}
          ref={panel}
          className={styles.linkPanel}
          role="group"
          aria-label={open.had !== null ? 'Change this link' : 'Link the selected words'}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              close();
            } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
              // Enter in a box applies; it never sends a form the editor sits in.
              e.preventDefault();
              apply();
            }
          }}
        >
          <LinkField
            label="Link goes to"
            value={draft}
            pages={pages}
            sections={sections}
            emptyNote={open.had !== null ? 'Empty: Apply takes the link off and keeps the words.' : 'Not set yet. Choose where the link goes.'}
            onChange={(h) => {
              setDraft(h);
              setProblem('');
            }}
          />
          {problem && <p className={styles.linkProblem} role="alert">{problem}</p>}
          <div className={styles.linkActions}>
            <button type="button" className={styles.primary} onClick={() => apply()}>Apply</button>
            {open.had !== null && <button type="button" className={styles.secondary} onClick={() => apply('')}>Remove link</button>}
            <button type="button" className={styles.ghost} onClick={close}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}

/** Photo fields also take the photo's focus point (stored next to it, see focusKey). */
export function Field({
  def,
  value,
  onChange,
  env,
  focus,
  onFocus,
  onPick,
}: {
  def: FieldDef;
  value: FieldValue | undefined;
  onChange: (v: FieldValue) => void;
  env: FieldEnv;
  focus?: FieldValue;
  onFocus?: (v: string) => void;
  onPick?: (url: string, alt: string) => void;
}) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const line = useRef<HTMLInputElement>(null);
  // Not in boxes that hold an address (a video link), only in words.
  // Nor in a box that holds a template for data (a feed's {field}, FieldDef.notWords).
  const facts = env.facts?.length && !/^(video|url)$/.test(def.key) && !def.notWords ? env.facts : null;
  const help = def.help ? <p className={styles.help}>{def.help}</p> : null;
  const str = typeof value === 'string' ? value : '';
  // A change to the field (including Undo) cancels any pending insertion.
  const insertDetail = (mode: FillMode) => facts && (
    <FactPick key={str} onCompareText={env.onCompareText} mode={mode} facts={facts} box={mode === 'line' ? line : area} label={def.label} onChange={onChange} />
  );

  if (def.canvasOnly) return null;
  switch (def.kind) {
    case 'text':
      return (
        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label htmlFor={id} className={styles.label}>
              {def.label}
            </label>
          </div>
          <input
            ref={line}
            id={id}
            className={styles.input}
            value={str}
            maxLength={def.max}
            placeholder={def.placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
          {help}
          {insertDetail('line')}
        </div>
      );
    case 'textarea':
      return (
        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label htmlFor={id} className={styles.label}>
              {def.label}
            </label>
          </div>
          <textarea
            ref={area}
            id={id}
            className={styles.textarea}
            rows={3}
            value={str}
            maxLength={def.max}
            placeholder={def.placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
          {help}
          {insertDetail('multi')}
        </div>
      );
    case 'rich':
      return (
        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label htmlFor={id} className={styles.label}>{def.label}</label>
            {insertDetail('rich')}
            <RichTools area={area} onChange={onChange} pages={env.linkSuggestions} sections={env.pageSections ?? []} />
          </div>
          <textarea
            ref={area}
            id={id}
            className={`${styles.textarea} ${styles.tall}`}
            rows={6}
            value={str}
            maxLength={def.max}
            onChange={(e) => onChange(e.target.value)}
          />
          {help}
          {insertDetail('rich')}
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
      return (
        <fieldset className={styles.linkField}>
          <legend className={styles.label}>{def.label}</legend>
          <div className={styles.field}>
            <label htmlFor={`${id}-l`} className={styles.subLabel}>Words</label>
            <input id={`${id}-l`} className={styles.input} value={v.label} maxLength={40} onChange={(e) => onChange({ ...v, label: e.target.value })} />
          </div>
          <LinkField value={v.href} pages={env.linkSuggestions} sections={env.pageSections ?? []} onChange={(href) => onChange({ ...v, href })} />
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

export function Segmented({
  label,
  value,
  options,
  onChange,
  help,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  help?: string;
}) {
  const name = useId();
  if (options.length > 3)
    return (
      <div>
        <Picker label={label} options={options} value={value} onChange={onChange} />
        {help && <p className={styles.help}>{help}</p>}
      </div>
    );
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

function itemTitle(item: ListItem, fields: { key: string; kind: string; canvasOnly?: true }[]) {
  const shown = fields.filter((f) => !f.canvasOnly);
  // A list with no one-line field (canvas pieces) is named by its words; others keep their one-line name.
  const kind = shown.some((f) => f.kind === 'text' && f.key !== 'imageAlt') ? 'text' : 'textarea';
  const key = shown.find((f) => f.kind === kind && item[f.key])?.key;
  return key ? ' · ' + String(item[key]).slice(0, 48) : '';
}

function ListField({
  def,
  value,
  env,
  onChange,
}: {
  def: Extract<FieldDef, { kind: 'list' }>;
  value: unknown;
  env: FieldEnv;
  onChange: (v: FieldValue) => void;
}) {
  const dndId = useId();
  // The first one is open: its words are the likeliest thing to change here.
  const [expanded, setExpanded] = useState<number | null>(0);
  const items = Array.isArray(value) ? (value as ListItem[]) : [];
  const set = (next: ListItem[]) => onChange(next);
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    setExpanded(to);
    set(next);
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  // Places are the ids: they only change when a drag ends.
  const ids = items.map((_, i) => `i${i}`);
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    move(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
  };
  const name = def.itemLabel.toLowerCase();
  return (
    <div className={styles.list}>
      <div className={styles.labelRow}>
        <span className={styles.label}>
          {def.label}
          {name === 'card' && items.length > 1 && <span className={styles.cardTip}>Move a card · <DotsSixVertical aria-hidden weight="bold" size={17} style={{ display: 'inline-block', verticalAlign: 'middle' }} /> Click or drag</span>}
        </span>
        {items.length < def.max && (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => {
              setExpanded(items.length);
              set([...items, emptyItem(def)]);
            }}
          >
            <Plus size={14} aria-hidden="true" /> Add {name}
          </button>
        )}
      </div>
      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <Choices
            noun={def.label}
            followAdds
            pagerFirst
            upcoming={name === 'card' ? items.map((item, i) => `Card ${i + 1}${itemTitle(item, def.fields)}`) : undefined}
          >
            {items.map((item, i) => (
              <details
                key={ids[i]}
                open={expanded === i}
                className={styles.itemGroup}
                onToggle={(e) => {
                  const open = e.currentTarget.open;
                  setExpanded((previous) => (open ? i : previous === i ? null : previous));
                }}
              >
                <summary className={styles.itemSummary}>
                  {def.itemLabel} {i + 1}
                  {itemTitle(item, def.fields)}
                </summary>
                <ListItemCard id={ids[i]} name={`${name} ${i + 1}`} only={items.length === 1}>
                  <div className={styles.itemTools}>
                    {items.length > 1 && <>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => move(i, i - 1)}
                      disabled={i === 0}
                      aria-label={`Move ${name} ${i + 1} up`}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => move(i, i + 1)}
                      disabled={i === items.length - 1}
                      aria-label={`Move ${name} ${i + 1} down`}
                    >
                      <ArrowDown size={15} />
                    </button>
                    </>}
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => set(items.filter((_, j) => j !== i))}
                      disabled={items.length <= def.min}
                      data-words=""
                      aria-label={`Remove ${name} ${i + 1}`}
                    >
                      <X size={15} aria-hidden="true" /> <span>Remove</span>
                    </button>
                  </div>
                  <Choices noun="item fields">
                    {def.fields.map((sub) => (
                      <Field
                        key={sub.key}
                        def={sub}
                        value={item[sub.key] as FieldValue}
                        env={env}
                        // A new photo starts centred again.
                        onChange={(v) =>
                          set(
                            items.map((it, j) =>
                              j === i ? { ...it, [sub.key]: v as string, ...(sub.kind === 'image' ? newPhoto(sub.key, def.fields, it[sub.key], v) : {}) } : it
                            )
                          )
                        }
                        focus={item[focusKey(sub.key)] as FieldValue}
                        onFocus={(v) => set(items.map((it, j) => (j === i ? { ...it, [focusKey(sub.key)]: v } : it)))}
                        onPick={
                          sub.kind === 'image'
                            ? (url, alt) => {
                                set(
                                  items.map((it, j) =>
                                    j === i ? { ...it, [sub.key]: url, ...newPhoto(sub.key, def.fields, it[sub.key], url, alt) } : it
                                  )
                                );
                              }
                            : undefined
                        }
                      />
                    ))}
                  </Choices>
                </ListItemCard>
              </details>
            ))}
          </Choices>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function ListItemCard({ id, name, only, children }: { id: string; name: string; /** Nothing to change places with. */ only: boolean; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <fieldset
      ref={setNodeRef}
      className={styles.item}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {/* The fold above already says which one this is. */}
      <legend className="sr-only">{name}</legend>
      {!only && (
        <button
          type="button"
          className={`${styles.grip} ${styles.itemGrip}`}
          {...attributes}
          {...listeners}
          aria-label={`Drag to move ${name}. Use space, then the arrow keys.`}
        >
          <DotsSixVertical size={16} weight="bold" />
        </button>
      )}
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
      <Choices noun="position settings" className={styles.areaGrid}>
        {AREA_PARTS.map((p) => (
          <div key={p.key} className={styles.field}>
            <label htmlFor={`${id}-${p.key}`} className={styles.subLabel} title={p.hint}>
              {p.label} %
            </label>
            <input
              id={`${id}-${p.key}`}
              className={styles.input}
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step={0.5}
              value={a[p.key]}
              onChange={(e) => set(p.key, e.target.value)}
            />
          </div>
        ))}
      </Choices>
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
      <label htmlFor={`${id}-q`} className={styles.label}>
        {label}
      </label>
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
      {error && (
        <p className={styles.help} role="alert">
          {error}
        </p>
      )}
      {results && results.length > 0 && (
        <Choices as="ul" noun="places" className={styles.geoResults}>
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
        </Choices>
      )}
      <p className={styles.help}>
        {pin ? (
          <>
            Pinned at {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}. Drag the pin on the page to move it, or zoom the map there.{' '}
            <button type="button" className={styles.inlineLink} onClick={() => onChange('')}>
              Remove the pin
            </button>
          </>
        ) : (
          (help ?? 'Search, then pick the right place from the list.')
        )}
      </p>
      <p className={styles.help}>Place search: Photon, with OpenStreetMap data.</p>
    </div>
  );
}

/** What changes along with a photo: the new one starts centred, with its own description (from the library) or none yet. */
export function newPhoto(key: string, fields: readonly FieldDef[], before: unknown, url: unknown, alt = ''): Record<string, string> {
  const altKey = altKeyFor(key, fields);
  return { [focusKey(key)]: '', ...(altKey && (alt || url !== before) ? { [altKey]: alt } : {}) };
}

/** The description field that goes with a photo field: `<key>Alt`, or `alt` next to a list's `image`. */
export function altKeyFor(key: string, fields: readonly FieldDef[]): string | null {
  if (fields.some((f) => f.key === `${key}Alt`)) return `${key}Alt`;
  if (key === 'image' && fields.some((f) => f.key === 'alt')) return 'alt';
  return null;
}
