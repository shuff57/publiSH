import { siteTimeZone } from '@/lib/site';
import { getD1 } from '@/lib/db';
import { campaignLocks, cardOptions, listAutomatics, listCampaigns, listNumbers } from '@/lib/campaigns';
import EmailCampaigns from '@/components/admin-ui/EmailCampaigns';
import { audienceOptions } from '@/lib/contact-tags';
import ui from '../admin-ui.module.css';
import styles from './email.module.css';

export const metadata = { title: 'Email' };
export const dynamic = 'force-dynamic';

// Admin → Email (email campaigns, step 2; lib/campaigns.ts): the list's numbers, campaign drafts, a preview, and a test
// send to the signed-in admin. Nothing is sent to the list from here yet; the locks say why sending is off.
export default async function EmailPage() {
  const db = getD1();
  const [numbers, campaigns, locks, options, automatics, audiences] = await Promise.all([
    listNumbers(db),
    listCampaigns(db).catch(() => []),
    campaignLocks(),
    cardOptions(db),
    listAutomatics(db).catch(() => []),
    audienceOptions(db).catch(() => []),
  ]);
  const stats = [
    { label: 'On the list', n: numbers.onList },
    { label: 'Joined this month', n: numbers.joinedThisMonth },
    { label: 'Left this month', n: numbers.leftThisMonth },
  ];
  return (
    <div className={`${ui.form} ${styles.page}`}>
      <div className={styles.narrow}>
        <h1 className={ui.title}>Email</h1>
        <p className={ui.sub}>Write emails for the people on your list, see how they look, and send a test to yourself. The list itself is in Contacts.</p>
      </div>
      <dl className={`${styles.stats} ${styles.narrow}`}>
        {stats.map((s) => (
          <div key={s.label} className={styles.stat}>
            <dt>{s.label}</dt>
            <dd>{s.n}</dd>
          </div>
        ))}
      </dl>
      {locks.length > 0 && (
        <section className={`${styles.locks} ${styles.narrow}`} aria-labelledby="email-locks">
          <h2 id="email-locks" className={styles.locksTitle}>Sending is off</h2>
          <ul>
            {locks.map((l) => (
              <li key={l.id}>{l.line}</li>
            ))}
          </ul>
          <p className={ui.help}>You can still write drafts and preview them.</p>
        </section>
      )}
      <EmailCampaigns initial={campaigns} automatics={automatics} locked={locks.length > 0} products={options.products} classes={options.classes} timeZone={siteTimeZone()} audiences={audiences} />
    </div>
  );
}
