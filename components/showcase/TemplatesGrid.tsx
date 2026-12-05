'use client';

// The Templates page's own part: every template as a card, filtered by kind of business. "View live"
// opens its sample site in the viewer; "Start with this one" opens the request form with it picked.
import { useState } from 'react';
import Link from 'next/link';
import styles from './PublishParts.module.css';

export interface GridTemplate {
  key: string;
  label: string;
  sample: string;
  description: string;
  category: string;
}

export default function TemplatesGrid({ templates, categories }: { templates: GridTemplate[]; categories: { key: string; label: string }[] }) {
  const [cat, setCat] = useState('all');
  const used = categories.filter((c) => templates.some((t) => t.category === c.key));
  return (
    <section className={styles.gridWrap} aria-labelledby="grid-title">
      <h2 id="grid-title" className="sr-only">All templates</h2>
      <div className={styles.chips} role="group" aria-label="Kinds of business">
        <button type="button" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>
          All <span>{templates.length}</span>
        </button>
        {used.map((c) => (
          <button key={c.key} type="button" aria-pressed={cat === c.key} onClick={() => setCat(c.key)}>
            {c.label} <span>{templates.filter((t) => t.category === c.key).length}</span>
          </button>
        ))}
      </div>
      <ul className={styles.grid}>
        {templates
          .filter((t) => cat === 'all' || t.category === cat)
          .map((t) => (
            <li key={t.key} className={styles.card}>
              <Link href={`/demo/${t.key}/view`} className={styles.shot} aria-label={`View the ${t.label} template live`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed card picture */}
                <img src={`/templates/cards/${t.key}.webp`} alt="" width={800} height={500} loading="lazy" />
              </Link>
              <h3>{t.label}</h3>
              <p className={styles.sample}>Sample: {t.sample}</p>
              <p className={styles.text}>{t.description}</p>
              <div className={styles.links}>
                <Link href={`/demo/${t.key}/view`} className="btn">View live</Link>
                <Link href={`/start?template=${t.key}`} className="btn btn-outline">Start with this one</Link>
              </div>
            </li>
          ))}
      </ul>
    </section>
  );
}
