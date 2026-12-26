import { possessive } from '@/lib/owner-input';
import CopyButton from './CopyButton';
import { longDate } from '@/lib/trials';
import type { SiteSearch } from '@/lib/search-console';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

// The Google Search Console block in a card's "Own domain" fold (lib/search-console.ts), under the mailbox: the TXT
// record Google gave for the site's domain, whether DNS shows it, and how far the steps are (verified, in Search
// Console, sitemap sent). Google is asked only when the owner presses a button. The record stays in DNS while the site is with us.

export const SEARCH_BUSY: Record<string, string> = { search_start: 'Asking Google…', search_check: 'Checking…', search_owner: 'Saving…', search_recheck: 'Asking Google…', search_forget: 'Forgetting…', search_release: 'Releasing…' };

export interface SearchView {
  /** The stored row, or null before the first "Get the record". */
  row: SiteSearch | null;
  /** The domain the site is verified as now (lib/search-console.ts propertyFor); null: only a workers.dev address so far. */
  property: string | null;
  /** Open to search (a free trial or a customer): only then is Google asked. */
  open: boolean;
  /** publiSH's Google key is set (GOOGLE_SEARCH_KEY). */
  ready: boolean;
}

export default function SearchPanel({ siteKey, name, view, error }: { siteKey: string; name: string; view: SearchView; error: string | null }) {
  const { row, property, open, ready } = view;
  const form = (action: 'start' | 'check' | 'recheck', label: string, disabled = false) => (
    <form method="post" action="/api/publish/owner/search">
      <input type="hidden" name="site" value={siteKey} />
      <input type="hidden" name="action" value={action} />
      <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={SEARCH_BUSY[`search_${action}`]} disabled={disabled}>
        {label}
      </button>
    </form>
  );
  const current = row && row.property === property && row.token ? row : null;
  const ours = !!property && /(^|\.)lefthanddev\.com$/.test(property);
  const found = !current ? null : current.txtSeenAt ? true : current.error === 'search_no_txt' ? false : null;
  const held = !!row && (!!row.clientGoogle || !!row.ownerUnsure);
  // Addresses we added whose list Google hasn't been read for since our last PUT (it may still land): Check again first.
  const unread = !!row && !held && !!row.ownerHistory && !!row.ownerPutAt && (!row.ownerReadAt || row.ownerReadAt < row.ownerPutAt);
  const heldNames = !row ? '' : [...(row.clientGoogle ? [row.clientGoogle] : []), ...row.ownerUnsure.split(' ').filter(Boolean)].join(', ');
  const clearForm = (
    <form method="post" action="/api/publish/owner/search">
      <input type="hidden" name="site" value={siteKey} />
      <input type="hidden" name="action" value="owner" />
      <input type="hidden" name="google" value="" />
      <button type="submit" className={ui.danger} data-busy={SEARCH_BUSY.search_owner} disabled={!ready}>Clear</button>
    </form>
  );
  // Only after Google refused to show us this property's owners (403, 404) or listed them without us, and DNS didn't
  // show our record gone (Clear forgets by itself when it does): the board may stop keeping the address. Forget itself
  // refuses while our record is still in their DNS.
  const forget = held && row!.ownerError === 'search_not_ours' && (
    <div className={styles.domainActions} style={{ marginTop: 12 }}>
      <form method="post" action="/api/publish/owner/search">
        <input type="hidden" name="site" value={siteKey} />
        <input type="hidden" name="action" value="forget" />
        <button type="submit" className={ui.danger} data-busy={SEARCH_BUSY.search_forget} disabled={!ready}>Forget (we no longer verify this)</button>
      </form>
      <p className={ui.help} style={{ margin: 0 }}>Only once DNS shows our record gone from {possessive(name)} domain (refused while it is there, or while DNS can’t be asked). We’ll stop tracking {heldNames} here. If Google still lists them, they may stay an owner; they can remove themselves in Search Console.</p>
    </div>
  );
  // The way out when Google can't be asked for us at all (publiSH's Google key unset, or now another account's): the row
  // goes with the owner's explicit confirm, and what is left at Google is kept in the board's records.
  // Without a key: only for a site no longer open to search (the server refuses it otherwise).
  const releaseAnyway = !!row && (held || unread) && (ready ? row.ownerError === 'search_not_ours' : !open) && (
    <form method="post" action="/api/publish/owner/search" className={styles.fields} style={{ marginTop: 12, marginBottom: 24 }} data-search-release>
      <input type="hidden" name="site" value={siteKey} />
      <input type="hidden" name="action" value="release" />
      <label className={`${ui.help} ${styles.check}`} style={{ alignItems: 'flex-start' }}>
        <input type="checkbox" name="confirm" value="yes" required />
        <span>
          Release anyway: the board stops tracking Search Console for {row.property}, so its domain can be removed. Left behind at Google:{' '}
          {[...(heldNames ? [heldNames] : []), ...(row.ownerHistory ? [`the owners we added (${row.ownerHistory.split(' ').join(', ')})`] : [])].join('; ') || 'nothing we know of'}, and any users added in Search Console. Take them off by hand (RUNBOOK §16).
        </span>
      </label>
      <div className={styles.saveRow}>
        <button type="submit" className={ui.danger} data-busy={SEARCH_BUSY.search_release}>Release anyway</button>
      </div>
    </form>
  );
  return (
    <section className={styles.mailbox} aria-label={`${possessive(name)} Google Search Console`} data-search>
      <h4 className={styles.subTitle}>Google Search Console</h4>
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {row && row.ownerStuck && (
        <p className={styles.note} data-kind="warn" role="status" data-search-stuck>
          Google keeps {row.ownerStuck.split(' ').filter(Boolean).join(', ')} as an owner of {row.property} (they may have verified it themselves), so the board can’t take it off. Remove it by hand in Search Console (RUNBOOK §16).
        </p>
      )}
      {!open && held && (
        <p className={styles.note} data-kind="warn" role="status" data-search-closed-owner>
          The site isn’t open to search now (paused, taken down or back to a preview), but {heldNames} {row!.clientGoogle && !row!.ownerUnsure ? 'is' : 'may be'} still an owner of {row!.property} at Google through us. Clear it unless they should keep it (a taken-down site is cleared by itself, and tried again each night).
        </p>
      )}
      {!open && held && (
        <div className={styles.domainActions} style={{ marginBottom: 16 }}>
          {clearForm}
        </div>
      )}
      {!current ? (
        <>
          {row && row.property !== property && <p className={styles.note} data-kind="warn">The site’s address is now {property ?? 'its workers.dev address'}: it needs a record of its own (the one for {row.property} can stay).</p>}
          {row && row.property !== property && unread && (
            <div className={styles.note} data-kind="warn" role="status" data-search-old-unread>
              <p style={{ margin: 0 }}>Google’s owners of {row.property} haven’t been read since our last change there. Check again before getting the record for the new address.</p>
              <div className={styles.domainActions}>{form('recheck', 'Check again', !ready)}</div>
            </div>
          )}
          {row && row.property !== property && (row.clientGoogle || row.ownerUnsure) && (
            // A client address still on the old address: it is cleared here before anything moves (search_owner_first).
            <div className={styles.note} data-kind="warn" role="status" data-search-old-owner>
              <p style={{ margin: 0 }}>
                {[...(row.clientGoogle ? [row.clientGoogle] : []), ...row.ownerUnsure.split(' ').filter(Boolean)].join(', ')} {row.clientGoogle && !row.ownerUnsure ? 'is' : 'may be'} still an owner of {row.property} at Google. Clear it before getting the record for the new address.
              </p>
              <div className={styles.domainActions}>
                {clearForm}
              </div>
              {forget}
              {releaseAnyway}
            </div>
          )}
          <p className={ui.help}>
            {!property
              ? 'The site is only at its workers.dev address, which Google can’t verify by DNS. Once its own domain is in use, get its record here.'
              : open
                ? `Google gives a record for ${property}. Once it is in DNS, this adds ${property} (and its subdomains) to Search Console under our account and sends Google its sitemap.`
                : `Once the site is open to search (a free trial, or a customer), get its record here. A preview’s sitemap is shut.`}
            {ready ? '' : ' Not available yet: publiSH’s Google connection has to be set up first.'}
          </p>
          <div className={styles.domainActions}>{form('start', 'Get the record', !open || !ready || !property)}</div>
        </>
      ) : (
        <>
          <p className={styles.domainLine}>
            <span>
              <code>{current.property}</code> (and its subdomains)
            </span>
            {current.checkedAt && <span>Checked {new Date(current.checkedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })}</span>}
          </p>
          {current.sitemapAt ? (
            <p className={styles.note} data-kind="ok">✓ In Search Console since {longDate(current.addedAt ?? current.sitemapAt)}, sitemap sent {longDate(current.sitemapAt)}. Keep the record below in DNS: Google checks it again now and then.</p>
          ) : current.addedAt ? (
            <p className={styles.note}>In Search Console. The sitemap goes once the site answers at its address: press Check now when it is live.</p>
          ) : current.verifiedAt ? (
            <p className={styles.note}>Verified with Google. Press Check now to add it to Search Console.</p>
          ) : ours ? (
            <p className={ui.help}>This address is ours: the record goes in lefthanddev.com’s DNS on Cloudflare. Then press Check now.</p>
          ) : (
            <p className={ui.help}>Ask {name} to add this record where their domain’s DNS is kept, next to the website records, then press Check now. It can take a few minutes to show.</p>
          )}
          <ul className={styles.records} aria-label={`Search Console record for ${current.property}`}>
            <li className={styles.mailRecord}>
              <span className={styles.mailWhat}>
                <span className={styles.recordType}>TXT</span>
                <span className={styles.mailPurpose}>Google Search Console</span>
                <span className={styles.mailFound} data-state={found === null ? 'unknown' : found ? 'found' : 'missing'}>
                  {found === null ? 'Not checked' : found ? '✓ Found' : 'Not found yet'}
                </span>
              </span>
              <span className={styles.recordPart}>
                <span className={ui.label}>Name</span>
                <code id={`search-${siteKey}-name`}>{current.property}</code>
                <CopyButton text={current.property} targetId={`search-${siteKey}-name`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
              </span>
              <span className={styles.recordPart}>
                <span className={ui.label}>Value</span>
                <code id={`search-${siteKey}-value`}>{current.token}</code>
                <CopyButton text={current.token} targetId={`search-${siteKey}-value`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
              </span>
            </li>
          </ul>
          <p className={ui.help}>Some DNS hosts want “@” as the name for the domain itself. Keep this record while the site is with us: taking it out unverifies it. If {name} leaves, they remove it from their DNS; that ends our access.</p>
          <div className={styles.domainActions}>{form('check', 'Check now', !ready)}</div>
          <p className={ui.help}>Google’s numbers for it come to {name} on Admin → Report (a site with its report key) and in the monthly report email (a live site with the report on): early on the 1st, final from the 5th.</p>
          <h5 className={ui.label} style={{ margin: '12px 0 4px' }}>In {possessive(name)} own Search Console</h5>
          {current.verifiedAt ? (
            <>
              <ol className={ui.help} style={{ margin: 0, paddingLeft: 20, listStyle: 'decimal' }}>
                <li>Save their Google address here: it becomes a Google-verified owner of {current.property} and its subdomains (Search Console and Google’s other tools for them, nothing above it).</li>
                <li>They add a Domain property for {current.property} in Google Search Console: it is verified at once. Nothing shows for them until they do, and Google sends no email.</li>
              </ol>
              {current.ownerAt && current.clientGoogle && <p className={styles.note} data-kind="ok">✓ {current.clientGoogle} added {longDate(current.ownerAt)}.</p>}
              {((current.clientGoogle && !current.ownerAt) || !!current.ownerUnsure || (!!current.clientGoogle && !!current.ownerError) || unread) && (
                <div className={styles.note} data-kind="warn" role="status">
                  <p style={{ margin: 0 }}>
                    {current.ownerUnsure || (current.clientGoogle && !current.ownerAt)
                      ? `We couldn’t confirm a change at Google for ${[...(current.clientGoogle && !current.ownerAt ? [current.clientGoogle] : []), ...current.ownerUnsure.split(' ').filter(Boolean)].join(', ')}.`
                      : unread
                        ? 'Google’s list hasn’t been read since our last change.'
                        : 'Google answered the last change with an error.'}{' '}
                    Check again to read Google’s list and settle it
                    {current.clientGoogle ? ` (keeping ${current.clientGoogle})` : ''}, or Clear to take off the ones we added (an address that was an owner before we added it stays one).
                  </p>
                  <div className={styles.domainActions}>
                    {(open || !current.clientGoogle) && form('recheck', 'Check again', !ready)}
                    {clearForm}
                  </div>
                </div>
              )}
              {forget}
              {releaseAnyway}
              <form method="post" action="/api/publish/owner/search" className={styles.fields}>
                <input type="hidden" name="site" value={siteKey} />
                <input type="hidden" name="action" value="owner" />
                <label className={ui.field}>
                  <span className={ui.label}>Their Google address</span>
                  <input className={ui.input} name="google" type="email" defaultValue={current.clientGoogle} placeholder="name@gmail.com" autoComplete="off" maxLength={320} />
                </label>
                <p className={ui.help}>
                  Clear it and save to take them off again, with every other owner added since we first gave access (an address that was an owner before stays one). People they added as users in Search Console aren’t owners: we can’t see or remove those, so ask {name} to remove them before they leave.
                </p>
                <div className={styles.saveRow}>
                  <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={SEARCH_BUSY.search_owner} disabled={!ready}>Save their Google address</button>
                </div>
              </form>
            </>
          ) : (
            <p className={ui.help}>Once the site is verified (Check now), add their Google address here so they can see it in their own Search Console.</p>
          )}
        </>
      )}
    </section>
  );
}
