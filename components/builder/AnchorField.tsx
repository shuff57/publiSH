'use client';

import { anchorProblem } from '@/lib/builder/validate';
import styles from './Editor.module.css';

/**
 * A section's link name (Section.anchor): a link to /page#name scrolls to it. Typed letters are kept to the shape a
 * name may have (lower-case letters, digits, hyphens); the page refuses a name it already uses, on save.
 */
export default function AnchorField({ id, value, onChange }: { id: string; value: string | undefined; onChange: (next: string | undefined) => void }) {
  const v = value ?? '';
  const problem = v ? anchorProblem(v) : null;
  return (
    <section className={styles.group} aria-label="Link to this section">
      <h3 className={styles.groupTitle}>Link to this section</h3>
      <div className={styles.field}>
        <label htmlFor={id} className={styles.label}>Link name</label>
        <input
          id={id}
          className={styles.input}
          value={v}
          maxLength={40}
          placeholder="projects"
          spellCheck={false}
          aria-describedby={`${id}-help`}
          onChange={(e) => {
            const next = e.target.value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^[^a-z]+/, '');
            onChange(next || undefined);
          }}
        />
        <p id={`${id}-help`} className={styles.help}>
          {problem ?? (v ? `Links to #${v} on this page scroll here.` : 'Optional. Then a link to #name, or this page’s address with #name, scrolls here.')}
        </p>
      </div>
    </section>
  );
}
