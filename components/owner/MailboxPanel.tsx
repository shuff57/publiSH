import { possessive } from '@/lib/owner-input';
import CopyButton from './CopyButton';
import { longDate } from '@/lib/trials';
import { defaultMailDomain, mailCard, onMailServer, type MailRow, type SiteMail } from '@/lib/site-mail';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

// The Mailbox block in a card's "Own domain" fold (lib/site-mail.ts, docs/mailbox-records.md), under the website
// records: the mail domain, where their mail goes today, then the records the setup-call script sent, each with Copy
// and found / not found from the board's DNS lookup. Our MX stays held back while their mail goes elsewhere, until the
// owner ticks "Move their mail here". The tick comes BEFORE the mailbox script when their mail goes elsewhere: once the
// domain is on our mail server it is treated as local whatever its MX says, so the script won't add it until then
// (mailCard's tickFirst). The records never depend on the website domain: they stay when it is removed.

export const MAIL_BUSY: Record<string, string> = { mail_save: 'Saving…', mail_move: 'Saving…', mail_hold: 'Saving…', mail_check: 'Looking up…' };

const checkedAt = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });

function Found({ found }: { found: boolean | null }) {
  const [state, text] = found === null ? ['unknown', 'Not checked'] : found ? ['found', '✓ Found'] : ['missing', 'Not found yet'];
  return <span className={styles.mailFound} data-state={state}>{text}</span>;
}

function Row({ r, id }: { r: MailRow; id: string }) {
  const valueLabel = r.verb === 'change' ? 'Change their existing record to this' : r.verb === 'keep' ? 'Already in place' : r.type === 'CNAME' ? 'Points to' : 'Value';
  return (
    <li className={styles.mailRecord} data-verb={r.verb}>
      <span className={styles.mailWhat}>
        <span className={styles.recordType}>{r.type}</span>
        <span className={styles.mailPurpose}>{r.purpose}</span>
        <Found found={r.found} />
      </span>
      <span className={styles.recordPart}>
        <span className={ui.label}>Name</span>
        <code id={`${id}-name`}>{r.name}</code>
        <CopyButton text={r.name} targetId={`${id}-name`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
      </span>
      <span className={styles.recordPart}>
        <span className={ui.label}>{valueLabel}</span>
        <code id={`${id}-value`}>{r.value}</code>
        <CopyButton text={r.value} targetId={`${id}-value`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
        {r.verb === 'unknown' && <span className={ui.help}>Not looked up yet. A domain can have only one of these: press Check now before they put it in.</span>}
        {r.verb === 'change' && r.purpose === 'Allowed senders' && <span className={ui.help}>Our include goes inside their one SPF record. Never a second SPF record: two break SPF for all their mail.</span>}
      </span>
    </li>
  );
}

export default function MailboxPanel({ siteKey, name, websiteHost, mail, error }: { siteKey: string; name: string; websiteHost: string | null; mail: SiteMail | null; error: string | null }) {
  const form = (action: 'save' | 'move' | 'hold' | 'check', body: React.ReactNode, cls?: string) => (
    <form method="post" action="/api/publish/owner/mail" className={cls}>
      <input type="hidden" name="site" value={siteKey} />
      <input type="hidden" name="action" value={action} />
      {body}
    </form>
  );
  const domainForm = (value: string, button: string) =>
    form(
      'save',
      <>
        <label className={ui.field}>
          <span className={ui.label}>Mail domain</span>
          <input className={ui.input} name="domain" defaultValue={value} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} required />
        </label>
        <p className={ui.help}>The mailbox lives here, like hello@{value || 'example.com'}. It is the website’s domain or the one above it.</p>
        <div className={styles.saveRow}>
          <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={MAIL_BUSY.mail_save}>{button}</button>
        </div>
      </>,
      styles.fields
    );
  const card = mail ? mailCard(mail) : null;
  return (
    <section className={styles.mailbox} aria-label={`${possessive(name)} mailbox`} data-mailbox>
      <h4 className={styles.subTitle}>Mailbox</h4>
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {!mail || !card ? (
        websiteHost ? (
          domainForm(defaultMailDomain(websiteHost), 'Save the mail domain')
        ) : (
          <p className={ui.help}>Connect the website domain first: the mailbox lives on it or on the domain above it.</p>
        )
      ) : (
        <>
          <p className={styles.domainLine}>
            <code>{mail.mailDomain}</code>
            {mail.checkedAt && <span>Looked up {checkedAt(mail.checkedAt)}</span>}
          </p>
          {mail.moveOkAt ? (
            <div className={styles.mailHold}>
              <p className={styles.note} data-kind="ok">
                ✓ Move their mail here: ticked {longDate(mail.moveOkAt)}. {card.waiting ? 'The mailbox script can add the domain now; our MX record shows below once it has run.' : 'Our MX record is shown below.'}
                {card.elsewhere ? ` Their mail still goes to ${card.elsewhere} until they change it.` : ''}
              </p>
              {onMailServer(mail) ? (
                <p className={ui.help}>The domain is on our mail server now. Taking it off is done with the mailbox script, not here.</p>
              ) : (
                form('hold', <button type="submit" className={styles.quietAction} data-busy={MAIL_BUSY.mail_hold}>Hold our MX back again</button>)
              )}
            </div>
          ) : card.elsewhere ? (
            <div className={styles.mailHold}>
              <p className={styles.note} data-kind="warn">
                {card.tickFirst
                  ? `Their mail goes to ${card.elsewhere} today. Tick Move their mail here with the client before running the mailbox script; the script won’t add the domain until then.`
                  : `Their mail goes to ${card.elsewhere} today. Our MX record is held back, so nothing changes for them yet. Talk it through with ${name} on the call; if they want their mail here, tick Move their mail here.`}
              </p>
              {form('move', <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={MAIL_BUSY.mail_move}>Move their mail here</button>)}
            </div>
          ) : !card.lookupOk ? (
            <div className={styles.mailHold}>
              <p className={styles.note} data-kind="warn">
                {card.tickFirst
                  ? 'Where their mail goes today couldn’t be looked up yet. Press Check now before running the mailbox script; if their mail goes elsewhere, tick Move their mail here with the client first, as the script won’t add the domain until then.'
                  : 'Where their mail goes today couldn’t be looked up yet. Our MX record is held back until it is (Check now), or until you tick Move their mail here.'}
              </p>
              {form('move', <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={MAIL_BUSY.mail_move}>Move their mail here</button>)}
            </div>
          ) : (
            <p className={styles.note} data-kind="ok">✓ No other mail server gets mail for {mail.mailDomain} today, so nothing is held back.</p>
          )}
          {card.waiting ? (
            <p className={styles.note}>
              {card.tickFirst ? 'Mail server not set up yet. The records to copy show here once the mailbox script has run.' : 'Mail server not set up yet: run the mailbox script on the setup call. The records to copy show here once it has run.'}
            </p>
          ) : (
            <>
              <p className={ui.help}>Ask {name} to put these where their domain’s DNS is kept, next to the website records. Each one turns Found once DNS has it.</p>
              {card.spfMany && <p className={styles.note} data-kind="alert">They have more than one SPF record, which breaks SPF for all their mail. The one below replaces them all.</p>}
              {card.theirDmarc && (
                <p className={styles.note} data-kind="warn">
                  They have a DMARC policy already: keep theirs and only ever tighten it. Don’t put in a second. <code className={styles.mailInline}>{card.theirDmarc}</code>
                </p>
              )}
              <ul className={styles.records} aria-label={`Mail records for ${mail.mailDomain}`}>
                {card.rows.map((r, i) => (
                  <Row key={`${r.type}-${r.name}-${i}`} r={r} id={`mail-${siteKey}-${i}`} />
                ))}
              </ul>
              <p className={ui.help}>
                Some DNS hosts want only the part before the domain as the name (“@” for {mail.mailDomain} itself). Once autoconfig, autodiscover and mta-sts are found, run the mailbox script again so the mail server gets their certificate.
              </p>
            </>
          )}
          <div className={styles.domainActions}>{form('check', <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={MAIL_BUSY.mail_check}>Check now</button>)}</div>
          {!mail.stalwartAt && websiteHost && (
            <details className={styles.mailChange}>
              <summary>Change the mail domain</summary>
              {domainForm(mail.mailDomain, 'Save the mail domain')}
            </details>
          )}
        </>
      )}
    </section>
  );
}
