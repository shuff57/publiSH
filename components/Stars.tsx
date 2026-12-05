/** Read-only stars, e.g. 4.6 out of 5. Screen readers get the number, not the glyphs. */
import styles from './Stars.module.css';

export default function Stars({ value, count, size = 14 }: { value: number; count?: number; size?: number }) {
  const pct = Math.max(0, Math.min(100, (value / 5) * 100));
  const label = `${value.toFixed(1)} out of 5 stars${count !== undefined ? `, ${count} ${count === 1 ? 'review' : 'reviews'}` : ''}`;
  return (
    <span className={styles.wrap} role="img" aria-label={label} style={{ fontSize: size }}>
      <span className={styles.track} aria-hidden="true">
        ★★★★★
        <span className={styles.fill} style={{ width: `${pct}%` }}>★★★★★</span>
      </span>
      {count !== undefined && <span className={styles.count} aria-hidden="true">({count})</span>}
    </span>
  );
}
