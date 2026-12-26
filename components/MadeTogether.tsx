// A hosted shop's "Made together" section (lib/credits-site.ts): pieces this maker helped make that another maker
// sells, from the shop's own copy of its credits. Each says plainly who sells it and links to where it is sold. The
// photos are served by publiSH (a card's photo, or the copy publiSH keeps of a hosted seller's, lib/credit-photos.ts),
// so this one page's img-src adds publiSH's origin and nothing else (lib/maker-csp.ts).
import type { SiteAnswer } from '@/lib/credits';
import styles from './MadeTogether.module.css';

export default function MadeTogether({ items }: { items: SiteAnswer['helped'] }) {
  if (!items.length) return null;
  return (
    <section className={`site-container ${styles.wrap}`} aria-labelledby="made-together-title">
      <h2 id="made-together-title" className={styles.title}>Made together</h2>
      <p className={styles.lead}>Pieces I helped make, sold by the makers I made them with.</p>
      <ul className={styles.list}>
        {items.map((c) => (
          <li key={c.id} className={styles.item}>
            <div className={styles.shot}>
              {c.photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- a photo served by publiSH
                <img src={c.photo} alt="" width={600} height={600} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
              ) : null}
            </div>
            <h3 className={styles.name}>
              <a href={c.url} rel="noopener">
                {c.name}
              </a>
            </h3>
            <p className={styles.seller}>
              Sold by <a href={c.seller.href} rel="noopener">{c.seller.name}</a>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
