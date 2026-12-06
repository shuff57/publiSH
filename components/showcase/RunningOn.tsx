import { SITES } from '@/lib/sites';
import styles from './PublishParts.module.css';

// "Running on publiSH" on Home: the client sites, as proof that publiSH runs real shops. Each
// site's words come from its own entry in lib/sites.ts. 4U3D is behind its Go Live switch for now.
const CLIENTS = [
  {
    key: '3d4u' as const,
    logo: '/templates/publish/4u3d-logo.svg',
    status: 'Opening soon',
    uses: ['Seasonal menus', 'Bespoke requests', 'Stripe checkout', 'Reviews'],
  },
];

export default function RunningOn() {
  return (
    <section className={styles.runningWrap} aria-labelledby="running-title">
      <h2 id="running-title" className={styles.runningTitle}>
        Running on publi<span>SH</span>
      </h2>
      {CLIENTS.map((c) => {
        const site = SITES[c.key];
        const host = new URL(site.legal.siteUrl).host;
        return (
          <a key={c.key} href={site.legal.siteUrl} className={styles.client}>
            <span className={styles.clientMark}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed logo */}
              <img src={c.logo} alt={site.name} width={147} height={40} />
            </span>
            <span className={styles.clientBody}>
              <span className={styles.clientStatus}>{c.status}</span>
              <span className={styles.clientName}>{site.name}</span>
              <span className={styles.clientText}>{site.description}</span>
              <span className={styles.clientUses}>{c.uses.join(' · ')}</span>
              <span className={styles.clientUrl}>{host}</span>
            </span>
          </a>
        );
      })}
    </section>
  );
}
