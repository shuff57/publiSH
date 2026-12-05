import type { ReactNode } from 'react';
import { LEGAL } from '@/lib/legal';
import styles from './LegalPage.module.css';

/** `updated`: a page changed after the others shows its own date (LEGAL.updated otherwise). */
export default function LegalPage({ title, updated = LEGAL.updated, children }: { title: string; updated?: string; children: ReactNode }) {
  return (
    <div className={`site-container ${styles.page}`}>
      <article className={styles.inner}>
        <h1 className={`page-title ${styles.title}`}>{title}</h1>
        <p className={styles.updated}>Last updated {updated}</p>
        <div className={styles.body}>{children}</div>
      </article>
    </div>
  );
}
