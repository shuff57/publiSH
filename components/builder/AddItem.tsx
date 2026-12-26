'use client';

// "+ Add a question" right under the last one, in the page editor only: the visitor's page never has it.
import { Plus } from '@phosphor-icons/react';
import { useEdit } from './EditContext';
import styles from './Editable.module.css';

export default function AddItem({ sid, count, children }: { sid: string; count: number; children: string }) {
  const add = useEdit()?.addItem;
  if (!add) return null;
  return <button type="button" className={styles.addItem} data-no-drag="" onClick={() => add(sid, 'items', count)}><Plus size={18} weight="bold" aria-hidden="true" /> {children}</button>;
}
