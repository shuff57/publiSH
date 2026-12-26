'use client';

import { useContext, Fragment, useEffect, useRef, useState } from 'react';
import RichBody, { inlineNodes } from './RichBody';
import type { BlockProps } from '@/lib/builder/adjust';
import { markedParts, parseInline } from '@/lib/builder/rich-text';
import { liftPlus } from '@/components/LiftPlus';
import { CanvasEditContext, useEdit } from './EditContext';
import styles from './Editable.module.css';

interface EditableProps {
  /** Section id and field path ("title", "items.2.text") the text belongs to. */
  sid: string;
  path: string;
  value: string;
  as?: React.ElementType;
  className?: string;
  /** Rich text: the class for each paragraph. */
  pClassName?: string;
  /**
   * line: one line (Enter finishes). multi: line breaks allowed. rich: paragraphs with marks. inline: like multi, and
   * on the page **bold**, *italic*, ==marks== and [links](/page) with no paragraph around them (lib/builder/rich-text.ts).
   */
  mode?: 'line' | 'multi' | 'rich' | 'inline';
  /** Shown in the editor when the text is empty. */
  placeholder?: string;
  id?: string;
  /** Where the block was moved or resized to (lib/builder/adjust.ts), on this element. */
  block?: BlockProps;
}

/**
 * Text on a page section. On the real site it is plain text. In the editor's preview it can be
 * clicked and typed into; every keystroke goes to the editor, which keeps the page and the side
 * panel in step. Rich text shows its **marks** while being edited, and the finished look after.
 */
/** "items.2.title" → "items.title": the same hook on every item, whatever its place. */
export const partOf = (path: string) => path.replace(/\.\d+(?=\.|$)/g, '');

/** A line of words with its ==marks== set apart (data-part="mark"); headings also lift a "+" between capitals. */
function withMarks(value: string, heading: boolean): React.ReactNode {
  const parts = markedParts(value);
  if (parts.length === 1 && !parts[0].marked) return heading ? liftPlus(value) : value;
  return parts.map((p, i) => {
    const words = heading ? liftPlus(p.text) : p.text;
    return p.marked ? <mark key={i} data-part="mark">{words}</mark> : <Fragment key={i}>{words}</Fragment>;
  });
}

export default function Editable({ sid, path, value, as: Tag = 'span', className, pClassName, mode = 'line', placeholder, id, block }: EditableProps) {
  const edit = useEdit();
  const inEditor = !!useContext(CanvasEditContext);
  const [active, setActive] = useState(false);
  // A new key after each edit gives React a fresh element: the browser has rewritten the old one's text.
  const [gen, setGen] = useState(0);
  // The text when typing began; React leaves the element's text alone while the owner types.
  const [frozen, setFrozen] = useState(value);
  const ref = useRef<HTMLElement>(null);
  /** The words were not being edited when this press began. */
  const first = useRef(false);

  useEffect(() => {
    if (!active || mode !== 'rich' || !ref.current) return;
    const el = ref.current;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [active, mode, gen]);

  // Headings in the display font: a "+" between capitals sits at their middle (components/LiftPlus.tsx).
  const heading = typeof Tag === 'string' && /^h[1-3]$/.test(Tag);
  // ==words== set apart (lib/builder/rich-text.ts): rich text does it itself; a heading or a line here.
  const shown = mode === 'rich' ? <RichBody src={value} className={pClassName} /> : mode === 'inline' ? inlineNodes(parseInline(value)) : withMarks(value, heading);
  // A stable hook for a site's custom CSS (lib/custom-css.ts): the field, item numbers dropped ("items.title").
  const part = partOf(path);
  // Which card this is, for the editor's preview only.
  const item = inEditor ? /\.(\d+)(?=\.|$)/.exec(path)?.[1] : undefined;
  if (!edit) return <Tag id={id} className={className} data-part={part} data-card-index={item} {...block}>{shown}</Tag>;

  const cls = `${className ?? ''} ${styles.editable}`;
  const finish = () => {
    setActive(false);
    setGen((g) => g + 1);
  };

  if (mode === 'rich' && !active) {
    return (
      <Tag
        key={`v${gen}`}
        id={id}
        className={cls}
        data-part={part} data-card-index={item}
        {...block}
        tabIndex={0}
        role="textbox"
        aria-multiline="true"
        aria-label="Edit text"
        data-empty={value ? undefined : ''}
        data-placeholder={placeholder}
        onFocus={() => {
          setFrozen(edit.raw?.(sid, path) ?? value);
          setActive(true);
          setGen((g) => g + 1);
        }}
      >
        {shown}
      </Tag>
    );
  }

  return (
    <Tag
      key={`e${gen}`}
      ref={ref}
      id={id}
      data-part={part} data-card-index={item}
      {...block}
      className={`${cls} ${mode === 'rich' ? `${pClassName ?? ''} ${styles.raw}` : ''}`}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck
      data-placeholder={placeholder}
      onFocus={() => {
        if (active) return;
        setFrozen(edit.raw?.(sid, path) ?? value);
        setActive(true);
      }}
      // The first click on a heading or a button's words picks them all, so typing replaces them; the next one places the cursor.
      onPointerDown={mode === 'line' ? () => { first.current = document.activeElement !== ref.current; } : undefined}
      onClick={mode === 'line' ? () => {
        if (!first.current || !ref.current || document.activeElement !== ref.current) return;
        first.current = false;
        const sel = window.getSelection();
        if (sel?.isCollapsed) sel.selectAllChildren(ref.current);
      } : undefined}
      onInput={(e: React.FormEvent<HTMLElement>) => {
        let t = e.currentTarget.innerText.replace(/\u00a0/g, ' ');
        if (mode === 'line') t = t.replace(/\s*\n\s*/g, ' ');
        edit.onEdit(sid, path, t);
      }}
      onBlur={finish}
      onKeyDown={(e: React.KeyboardEvent<HTMLElement>) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && mode === 'line')) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    >
      {active ? frozen : value}
    </Tag>
  );
}
