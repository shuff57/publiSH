import Link from 'next/link';
import { HOSTED_SITES_PATH } from '@/lib/showcase';
import { SITES } from '@/lib/sites';
import styles from './PublishParts.module.css';

// Only sites already listed publicly belong here. The hosting ledger also includes private previews.
const CLIENTS = [
  {
    key: '4u3d' as const,
    logo: '/templates/publish/4u3d-logo.svg',
    status: 'Opening soon',
    uses: ['Seasonal menus', 'Bespoke requests', 'Stripe checkout', 'Reviews'],
  },
];

export function HostedSiteCards() {
  return (
    <ul className={styles.clients} role="list">
      {CLIENTS.map((c) => {
        const site = SITES[c.key];
        return (
          <li key={c.key}>
            <a href={site.legal.siteUrl} className={styles.client}>
              <span className={styles.clientMark}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed logo */}
                <img src={c.logo} alt="" width={147} height={40} />
              </span>
              <span className={styles.clientBody}>
                <span className={styles.clientStatus}>{c.status}</span>
                <span className={styles.clientName}>{site.name}</span>
                <span className={styles.clientText}>{site.description}</span>
                <span className={styles.clientUses}>{c.uses.join(' · ')}</span>
                <span className={styles.clientUrl}>Visit {site.name} <span aria-hidden="true">↗</span></span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export default function RunningOn() {
  return (
    <section className={styles.runningWrap} aria-labelledby="running-title">
      <div className={styles.runningHead}>
        <h2 id="running-title" className={styles.runningTitle}>
          Running on publi<span>SH</span>
        </h2>
        <Link href={HOSTED_SITES_PATH} className={styles.clientUrl}>Browse hosted sites</Link>
      </div>
      <HostedSiteCards />
    </section>
  );
}
