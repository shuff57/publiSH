'use client';

import { useId } from 'react';
import styles from './StarInput.module.css';

const WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

/** Pick 1 to 5 stars: a real radio group, so keyboards and screen readers work as usual. */
export default function StarInput({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const name = useId();
  return (
    <fieldset className={styles.set}>
      <legend className={styles.legend}>{label}</legend>
      <div className={styles.row}>
        <div className={styles.stars} data-value={value}>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={styles.star} data-on={n <= value}>
              <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} />
              <span aria-hidden="true">★</span>
              <span className={styles.sr}>{n} {n === 1 ? 'star' : 'stars'}, {WORDS[n]}</span>
            </label>
          ))}
        </div>
        <span className={styles.word} aria-hidden="true">{WORDS[value] ?? ''}</span>
      </div>
    </fieldset>
  );
}
