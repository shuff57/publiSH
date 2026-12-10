// A site made by hand with scripts/provision-site.ts (no /join request behind it) joins the owner board here.
// Plain form post, no script: the key goes to /api/publish/owner/site, which adds a ledger row (a preview).
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './JoinBoard.module.css';

export default function AddSiteForm() {
  return (
    <section aria-labelledby="add-site-title" className={styles.board}>
      <h2 id="add-site-title" className={styles.title}>Add a site made by hand</h2>
      <p className={ui.help}>
        For a site you built with the provisioning command and no /join request. Sites made from a request join the board when you press “Built”.
        The card appears above as a preview at <code>KEY-staging.your-account.workers.dev</code>; if that address does not answer, the key is wrong.
      </p>
      <form method="post" action="/api/publish/owner/site" className={styles.card}>
        <div className={styles.fields}>
          <div className={ui.field}>
            <label htmlFor="add-site-key" className={ui.label}>Site key</label>
            <input id="add-site-key" name="site" className={ui.input} required maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="tryout-a1" autoComplete="off" spellCheck={false} />
          </div>
          <div className={ui.field}>
            <label htmlFor="add-site-name" className={ui.label}>Client name (optional)</label>
            <input id="add-site-name" name="name" className={ui.input} maxLength={120} placeholder="Hanna’s Bakery" autoComplete="off" />
          </div>
          <button type="submit" className={ui.secondary}>Add to the board</button>
        </div>
      </form>
    </section>
  );
}
