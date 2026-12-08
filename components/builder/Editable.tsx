'use client';

import { useEffect, useRef, useState } from 'react';
import RichBody from './RichBody';
import { liftPlus } from '@/components/LiftPlus';
import { useEdit } from './EditContext';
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
  /** line: one line (Enter finishes). multi: line breaks allowed. rich: paragraphs with marks. */
  mode?: 'line' | 'multi' | 'rich';
  /** Shown in the editor when the text is empty. */
  placeholder?: string;
  id?: string;
}

/**
 * Text on a page section. On the real site it is plain text. In the editor's preview it can be
 * clicked and typed into; every keystroke goes to the editor, which keeps the page and the side
 * panel in step. Rich text shows its **marks** while being edited, and the finished look after.
 */
export default function Editable({ sid, path, value, as: Tag = 'span', className, pClassName, mode = 'line', placeholder, id }: EditableProps) {
  const edit = useEdit();
  const [active, setActive] = useState(false);
  // A new key after each edit gives React a fresh element: the browser has rewritten the old one's text.
  const [gen, setGen] = useState(0);
  // The text when typing began; React leaves the element's text alone while the owner types.
  const [frozen, setFrozen] = useState(value);
  const ref = useRef<HTMLElement>(null);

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
  const shown = mode === 'rich' ? <RichBody src={value} className={pClassName} /> : heading ? liftPlus(value) : value;
  if (!edit) return <Tag id={id} className={className}>{shown}</Tag>;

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
        tabIndex={0}
        role="textbox"
        aria-multiline="true"
        aria-label="Edit text"
        data-empty={value ? undefined : ''}
        data-placeholder={placeholder}
        onFocus={() => {
          setFrozen(value);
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
      className={`${cls} ${mode === 'rich' ? `${pClassName ?? ''} ${styles.raw}` : ''}`}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck
      data-placeholder={placeholder}
      onFocus={() => {
        if (active) return;
        setFrozen(value);
        setActive(true);
      }}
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
