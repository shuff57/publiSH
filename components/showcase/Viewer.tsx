'use client';

import { useState } from 'react';
import Link from 'next/link';
import styles from './Viewer.module.css';
import Wordmark from './Wordmark';

/** The viewer's bar and frame (app/demo/[key]/view). */
export default function Viewer({ templateKey, label, sample }: { templateKey: string; label: string; sample: string }) {
  const [size, setSize] = useState<'desktop' | 'phone'>('desktop');
  return (
    <div className={styles.viewer}>
      <div className={styles.bar}>
        <Link href="/" className={styles.brand} aria-label="publiSH home">
          <Wordmark className={styles.mark} />
        </Link>
        <Link href="/templates" className="btn btn-outline">All templates</Link>
        <div className={styles.name}>
          <h1>{label}</h1>
          <span>Sample: {sample}</span>
        </div>
        <div className={styles.size} role="group" aria-label="Preview size">
          <button type="button" aria-pressed={size === 'desktop'} onClick={() => setSize('desktop')}>Computer</button>
          <button type="button" aria-pressed={size === 'phone'} onClick={() => setSize('phone')}>Phone</button>
        </div>
        <Link href={`/demo/${templateKey}/edit`} className="btn btn-outline">Try the editor</Link>
        <Link href={`/start?template=${templateKey}`} className="btn">Start with this one</Link>
      </div>
      <div className={styles.stage} data-size={size}>
        <iframe src={`/demo/${templateKey}?in=viewer`} title={`${label} template, as a sample site`} />
      </div>
    </div>
  );
}
