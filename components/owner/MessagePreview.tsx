'use client';

import { useEffect, useRef, useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

/** Expand the original read-only field so keyboard copying and manual selection keep the same target. */
export default function MessagePreview({ id, title, text }: { id: string; title: string; text: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const field = box.current;
    if (!field) return;
    let width = 0;
    const fit = () => {
      if (!field.clientWidth) return; // A closed card will be measured when it opens.
      if (!expanded) {
        setOverflow(field.scrollHeight > field.clientHeight + 1);
        return;
      }
      if (width === field.clientWidth) return;
      width = field.clientWidth;
      // Reset to eight rows first so wider layouts can shrink as well as grow.
      field.style.height = '';
      const border = field.offsetHeight - field.clientHeight;
      field.style.height = `${field.scrollHeight + border}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(field);
    return () => {
      observer.disconnect();
      field.style.height = '';
    };
  }, [expanded, text]);

  return (
    <>
      {(overflow || expanded) && (
        <button type="button" className={styles.expandMessage} aria-expanded={expanded} aria-controls={id}
          onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Collapse message' : 'Show full message'}
        </button>
      )}
      <textarea ref={box} id={id} aria-label={title} className={`${ui.textarea} ${styles.messageBox}`}
        readOnly rows={8} value={text} />
    </>
  );
}
