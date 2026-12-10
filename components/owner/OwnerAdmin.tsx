import Link from 'next/link';
import Wordmark from '@/components/showcase/Wordmark';
import { ADMIN_THEME, themeCss } from '@/lib/site-theme';
import { LHD_SWITCHER } from '@/lib/showcase';
import type { OwnerSession } from '@/lib/publish-owner';
import type { OwnerSiteRow, Reach } from '@/lib/publish-owner-sites';
import { HOSTING_MONTHLY, HOSTING_NAME } from '@/lib/hosting-plans';
import { STATUSES, longDate, messageSent, type HostedSite, type Stage } from '@/lib/trials';
import CopyButton from './CopyButton';
import ReceiptEmail from './ReceiptEmail';
import AmountField from './AmountField';
import BoardKeys from './BoardKeys';
import { previewEmail } from '@/lib/preview';
import { FALLBACK_ORIGIN, looksBare, type SiteDomain } from '@/lib/custom-domains';
import shell from '@/app/(admin)/admin/admin-layout.module.css';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

// publiSH's own admin (publish.lefthanddev.com/admin): the hosted sites, each with a way into its admin,
// for the platform owner only (lib/publish-owner.ts). Plain forms and links: no client code of its own.

const ERRORS: Record<string, string> = {
  not_owner: 'That LeftHandDev account is not the publiSH owner, so it can’t open this page.',
  lhd_unverified: 'LeftHandDev has not verified that account’s email yet.',
  lhd_cancelled: 'Sign-in was cancelled.',
  lhd_failed: 'Sign-in didn’t finish. Try again.',
  lhd_not_set_up: 'LeftHandDev sign-in is not set up on this site yet.',
  owner_not_set_up: 'The owner page is not set up on this site yet.',
  throttled: 'Too many tries. Wait a few minutes, then try again.',
  signed_out: 'Your session ended. Sign in again.',
  unavailable: 'That site could not be asked just now. Try again in a minute.',
  refused: 'That site did not accept the owner sign-in.',
  open_failed: 'That site’s admin could not be opened. Try again.',
  add_failed: 'That site was not added. A site key is lowercase letters, numbers and single hyphens, and a built-in site is on the board already.',
  trial_failed: 'That change was not saved. Check the email address and try again.',
  billing_off: 'Stripe is not connected yet, so no billing link can be made. It needs the Stripe key set on publiSH’s Worker.',
  billing_failed: 'Stripe could not make that. Nothing was charged or sent.',
  billing_email: 'Stripe needs the customer’s own email address for receipts (not the preview login). Add it in Billing, like name@example.com.',
  billing_amount: 'That setup fee wasn’t read as dollars. It’s back in its box: write it like 250 or 1,500.50.',
  billing_nocustomer: 'There is no Stripe customer for this site yet: make a setup invoice or a subscription link first.',
  password_failed: 'The site didn’t make a password just now. Nothing changed; the old password still works. Try again in a minute.',
  password_off: 'Making passwords isn’t set up on publiSH yet (its keys aren’t set). Nothing changed.',
  password_not_preview: 'Only a preview or trial keeps a password on the board. A customer signs in with their own LeftHandDev login.',
  password_other_login: 'This card names a different editor login, so the site’s preview password would be shown next to the wrong email. Nothing changed.',
  password_limited: 'That site has made a few passwords already. Wait a few minutes, then try again.',
  domain_bad: 'That wasn’t read as a domain. Write it like www.example.com or example.com, without spaces.',
  domain_own: 'That is one of our own addresses (lefthanddev.com, workers.dev), not the client’s domain.',
  domain_taken: 'Another site on the board has that domain already. Remove it there first.',
  domain_has: 'This site has a domain already. Remove it first to connect a different one.',
  domain_cloudflare: 'Cloudflare already holds that domain for another site or account, so it wasn’t added. Nothing changed.',
  domain_failed: 'Cloudflare didn’t answer just now. Nothing changed. Try again in a minute.',
  domain_off: 'Connecting domains isn’t set up on publiSH yet (its Cloudflare token and zone aren’t set). Nothing changed.',
  domain_none: 'This site has no domain to check. Add one first.',
};

export const ownerError = (code: string | undefined) => (code && ERRORS[code]) || null;

/** The owner pages' shell (header, admin look); the Marketing tab shares it (components/owner/MarketingBoard.tsx). */
export function Frame({ owner, children }: { owner: OwnerSession | null; children: React.ReactNode }) {
  return (
    <div className={shell.shell}>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(ADMIN_THEME, `.${shell.shell}`) }} />
      <header className={shell.header}>
        <div className={shell.brandRow}>
          <Link href="/admin" className={shell.brand} aria-label="publiSH owner admin">
            <Wordmark className={shell.wordmark} />
            <span className={shell.brandSep} aria-hidden="true" />
            <span className={shell.siteName}>Owner</span>
          </Link>
        </div>
        <div className={styles.tools}>
          {/* The LeftHandDev apps grid only; signing out is this page's own button (a POST). */}
          <div data-lhd-switcher data-show="apps" />
          {owner && (
            <form method="post" action="/api/publish/owner/signout">
              <button type="submit" className={ui.ghost}>Sign out</button>
            </form>
          )}
        </div>
      </header>
      {/* The root layout owns the page's main landmark. */}
      <div className={shell.main}>{children}</div>
      <script src={LHD_SWITCHER.src} integrity={LHD_SWITCHER.integrity} crossOrigin="anonymous" defer />
    </div>
  );
}

export function OwnerSignIn({ error, notice, ready }: { error: string | null; notice?: string; ready: boolean }) {
  return (
    <Frame owner={null}>
      <section className={styles.card}>
        <h1 className={ui.title}>publiSH owner</h1>
        <p className={ui.sub}>For the owner of publiSH only. Sign in with your LeftHandDev account.</p>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {notice && !error && <p className={styles.notice} role="status">{notice}</p>}
        {ready ? (
          // A plain link on purpose: a redirect endpoint (a full navigation to LeftHandDev), not a page.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a className={ui.primary} href="/api/publish/login/start?for=admin">Log in with LeftHandDev</a>
        ) : (
          <p className={ui.help}>The owner page is not set up on this site yet.</p>
        )}
      </section>
    </Frame>
  );
}

const REACH: Record<Reach, string> = { up: 'Answering', down: 'Not answering', unknown: 'Couldn’t check' };

/** One hosted site on the trials board: its ledger row, where it stands, and the message to send. */
export interface TrialCard {
  key: string;
  name: string;
  url: string;
  editorUrl: string;
  site: HostedSite;
  /** Has a ledger row. A site without one is only offered for tracking. */
  tracked: boolean;
  /** Visits in the last 30 days, for a running trial. null: not readable just now. undefined: not a running trial. */
  visits?: number | null;
  /** How far the client is with Get started. null: not readable just now. undefined: not a preview or trial. */
  setup?: { stepsDone: number; steps: number; answered: number; questions: number } | null;
  stage: Stage;
  /** Ready-to-send text for the stage (lib/trials.ts messageFor), or null when there is nothing to send. */
  message: string | null;
  messageTitle: string;
  /** The date the trial ends, "May 3, 2027", or ''. */
  endsOn: string;
  email: string;
  /** The client's preview password, when the board keeps one (lib/preview-login.ts). */
  password?: string;
  /** The site takes its stage from the board (lib/site-stage.ts): Back to preview and the help line show. */
  stageFromBoard?: boolean;
  /** Made by scripts/provision-site.ts, not in lib/sites.ts: no preview-password key is set up for it yet. */
  provisioned?: boolean;
  /** Its own domain (lib/custom-domains.ts): null for none yet; undefined when the site can't have one (its stage isn't the board's). */
  domain?: SiteDomain | null;
  /** publiSH can ask Cloudflare (its token and zone are set), so a domain can be added. */
  domainReady?: boolean;
}

const STATUS_LABEL: Record<(typeof STATUSES)[number], string> = { preview: 'Preview', trial: 'Free trial', paused: 'Paused', customer: 'Customer', taken_down: 'Taken down' };

/** A Stripe link just made for the owner to copy (lib/billing-stripe.ts). Shown once; never stored. */
export interface MadeLink {
  url: string;
  site: string;
  kind: string;
}

const MADE_TITLE: Record<string, string> = {
  setup_invoice: 'Setup invoice made. The customer pays on Stripe’s page:',
  subscribe_link: 'Subscription link made. It works for 24 hours; make another after that:',
  card_link: 'Card-update link made:',
};
const BILLING_LABEL: Record<string, string> = { '': 'No subscription yet', active: 'Subscription paid up', past_due: 'Payment failed', canceled: 'Subscription cancelled' };

/** How to connect Stripe, shown wherever billing is blocked (one short fold, no trip to the top of the board). */
function ConnectStripe() {
  return (
    <details className={styles.howto}>
      <summary>How to connect Stripe</summary>
      <p className={ui.help}>Put your Stripe secret key on publiSH once (<code>npx wrangler secret put PUBLISH_STRIPE_SECRET_KEY --env showcase</code>), then reload this page. Start with a test key: nothing real is charged with it.</p>
    </details>
  );
}

/** The billing panel on a site's card: what Stripe knows, and the buttons that ask it for a link. Three jobs, apart. */
function Billing({ c, stripe, made, error, typedAmount, twin }: { c: TrialCard; stripe: 'test' | 'live' | null; made?: MadeLink; error?: string | null; typedAmount?: string; /** The setup fee is asked under the card's note too (same form). */ twin?: boolean }) {
  const has = Boolean(c.site.stripeCustomerId);
  const off = stripe === null;
  const justMade = made && made.site === c.key;
  // A new Stripe customer needs a real email, asked once for both jobs and filled from the client's record
  // when that is a real address (the preview login is not one).
  const known = c.site.editorEmail && c.site.editorEmail !== previewEmail(c.key) ? c.site.editorEmail : '';
  const plan = c.site.plan;
  return (
    <div className={styles.billing}>
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {off ? (
        <div className={ui.help}>Off until Stripe is connected; the buttons wake up once it is. <ConnectStripe /></div>
      ) : (
        <p className={ui.help}>
          {stripe === 'test' ? 'Stripe test mode: nothing real is charged.' : 'Stripe live mode.'} {BILLING_LABEL[c.site.billing] ?? c.site.billing}.
        </p>
      )}
      {justMade && (
        <div className={styles.madeLink} role="status">
          <p>{MADE_TITLE[made.kind] ?? 'Link made:'}</p>
          <div className={styles.copyRow}>
            <input id={`link-${c.key}`} className={ui.input} readOnly value={made.url} aria-label="Stripe link" />
            <CopyButton text={made.url} targetId={`link-${c.key}`} className={ui.primary}>Copy link</CopyButton>
          </div>
        </div>
      )}
      {!has && !off && <div className={styles.jobWide}><ReceiptEmail forms={[`setup-${c.key}`, `sub-${c.key}`]} initial={known} disabled={off} className={ui.input} labelClass={ui.label} fieldClass={ui.field} hintClass={styles.fieldHint} /></div>}
      <div className={styles.billingJobs}>
        {!c.site.setupPaid && <form id={`setup-${c.key}`} method="post" action="/api/publish/owner/billing" className={styles.job}>
          <h4 className={styles.jobTitle}>Setup fee</h4>
          <input type="hidden" name="site" value={c.key} />
          <input type="hidden" name="action" value="setup_invoice" />
          {!off && (
            <label className={ui.field}>
              <span className={ui.label}>Amount</span>
              <AmountField initial={typedAmount ?? ''} invalid={typedAmount !== undefined} required={!twin} className={ui.input} hintClass={styles.fieldHint} moneyClass={ui.money} />
            </label>
          )}
          <button type="submit" className={ui.secondary} disabled={off} data-busy="Asking Stripe…">Create setup invoice</button>
        </form>}
        {!c.site.stripeSubscriptionId && <form id={`sub-${c.key}`} method="post" action="/api/publish/owner/billing" className={styles.job}>
          <h4 className={styles.jobTitle}>Monthly hosting</h4>
          <input type="hidden" name="site" value={c.key} />
          <input type="hidden" name="action" value="subscribe_link" />
          {!off && <div className={ui.two}>
            {plan ? (
              // The plan is the client's (set under "Client, plan and notes"); shown here, not asked again.
              <input type="hidden" name="plan" value={plan} />
            ) : (
              <label className={ui.field}>
                <span className={ui.label}>Plan</span>
                <select className={ui.select} name="plan" defaultValue="site" disabled={off}>
                  {(['site', 'shop'] as const).map((p) => (
                    <option key={p} value={p}>{HOSTING_NAME[p]}</option>
                  ))}
                </select>
              </label>
            )}
            <label className={ui.field}>
              <span className={ui.label}>Billed</span>
              <select className={ui.select} name="interval" defaultValue="month" disabled={off}>
                <option value="month">Monthly</option>
                <option value="year">Yearly (save two months)</option>
              </select>
            </label>
          </div>}
          <button type="submit" className={ui.secondary} disabled={off} data-busy="Asking Stripe…">Create subscription link</button>
        </form>}
        {has && (
          <form method="post" action="/api/publish/owner/billing" className={styles.job}>
            <h4 className={styles.jobTitle}>Their card</h4>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="card_link" />
            <p className={ui.help}>Stripe’s page where they change their card or cancel. It needs the customer portal switched on once in Stripe’s dashboard.</p>
            <button type="submit" className={ui.secondary} disabled={off} data-busy="Asking Stripe…">Card-update link</button>
          </form>
        )}
      </div>
    </div>
  );
}

/** The board's stage groups, in the order a site moves through them. */
const GROUPS: { status: TrialCard['site']['status'] | 'untracked'; title: string; tile: string }[] = [
  { status: 'customer', title: 'Live customers', tile: 'Live' },
  { status: 'trial', title: 'Free trials', tile: 'Free trials' },
  { status: 'preview', title: 'Previews', tile: 'Previews' },
  { status: 'paused', title: 'Paused', tile: 'Paused' },
  { status: 'taken_down', title: 'Taken down', tile: 'Taken down' },
  { status: 'untracked', title: 'Not on the board yet', tile: 'Not tracked' },
];
const groupOf = (c: TrialCard) => (c.tracked ? c.site.status : 'untracked');
// A message the owner marked as sent takes the card off the list until the stage or the message changes (lib/trials.ts messageSent).
const needsLook = (c: TrialCard) => c.tracked && (c.stage.tone === 'alert' || c.stage.tone === 'warn') && !messageSent(c.site, c.stage);

/** "Open admin" for a site: the owner handoff when it has one, else its own sign-in. */
function OpenAdmin({ row, url }: { row?: OwnerSiteRow; url: string }) {
  if (row?.open === 'handoff') {
    return (
      <form method="post" action="/api/publish/owner/open">
        <input type="hidden" name="site" value={row.key} />
        <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy="Opening…">Open admin ↗</button>
      </form>
    );
  }
  return <a className={`${ui.secondary} ${styles.control}`} href={`${url}/admin`} target="_blank" rel="noreferrer" title="Opens its own sign-in">Open admin ↗</a>;
}

const BUSY: Record<string, string> = { domain_add: 'Adding the domain…', domain_check: 'Checking…', domain_remove: 'Removing…', password: 'Making a password…', preview: 'Moving back…', start: 'Starting the trial…', customer: 'Making it live…', pause: 'Pausing…', takedown: 'Taking it down…' };

/** What a stage button did, said on its card when the page comes back. */
function finishLine(c: TrialCard, did: string): string {
  const name = c.site.client || c.name;
  switch (did) {
    case 'start':
      return `${name}: free trial started${c.endsOn ? `, two months until ${c.endsOn}` : ''}.${c.message ? ' Next: send them the message below.' : ''}`;
    case 'customer':
      return `${name} is live now and sits under Live customers.${c.site.setupPaid ? '' : c.message ? ' Next: send the setup-fee note below.' : ' Next: the setup fee, under Client and billing.'}`;
    case 'preview':
      return `${name} is back to a preview: hidden from search again.`;
    case 'pause':
      return `${name} is paused: visitors see “this preview has ended”. Nothing is deleted.`;
    case 'takedown':
      return `${name} is taken down. Nothing is deleted, and it can come back.`;
    case 'track':
      return `${name} is on the board now, as a preview.`;
    case 'password':
      return `${name}: new password made. Copy it below and send it; the old one no longer works.`;
    case 'sent':
      return `${name}: ${sentName(c).toLowerCase()}, noted. It’s off the needs-a-look list until the stage or the message changes.`;
    case 'domain_add':
      return c.domain ? `${name}: ${c.domain.hostname} added. Next: send the client the records under Own domain.` : '';
    case 'domain_check':
      return c.domain ? `${name}: ${c.domain.hostname} checked: ${domainState(c.domain).toLowerCase()}.` : '';
    case 'domain_remove':
      return `${name}: the domain is removed. The site is at its lefthanddev address only.`;
    default:
      return '';
  }
}
const ACTION_NAME: Record<string, string> = { domain_add: 'Add the domain', domain_check: 'Check now', domain_remove: 'Remove the domain', password: 'Make a password', preview: 'Back to preview', start: 'Start the free trial', customer: 'Make it live', pause: 'Pause the site', takedown: 'Take it down', track: 'Track this site', sent: 'Mark as sent' };
/** "Reminder sent", "Setup-fee note sent": the card's message title, said as done. */
const sentName = (c: TrialCard) => c.messageTitle.replace(/ to send$/, ' sent');

/** Where a site is on its way from preview to paying customer, counted as done. */
function Steps({ c }: { c: TrialCard }) {
  const s = c.site;
  const steps = [
    { label: 'Preview sent', done: s.status !== 'preview' },
    { label: 'Free trial', done: Boolean(s.trialStartedAt) || s.status === 'customer' },
    { label: 'Live', done: s.status === 'customer' },
    { label: 'Setup fee paid', done: s.setupPaid },
    { label: 'Subscription', done: s.billing === 'active' || Boolean(s.stripeSubscriptionId) },
  ];
  const done = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done)?.label;
  return (
    <div className={styles.steps} aria-label={`${done} of ${steps.length} steps done`}>
      <span className={styles.stepsCount}>{done === steps.length ? '✓ All 5 done' : `${done} of ${steps.length} done`}</span>
      <ol>
        {steps.map((x) => (
          <li key={x.label} data-done={x.done || undefined} data-next={x.label === next || undefined}>
            {x.done ? '✓ ' : x.label === next ? 'Next: ' : ''}{x.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The stage buttons: moving forward on the left, pausing and taking down apart on the right. */
function StageActions({ c, only }: { c: TrialCard; only: 'forward' | 'stop' }) {
  const s = c.site.status;
  const shown = (['preview', 'start', 'customer', 'pause', 'takedown'] as const).filter((action) => {
    // Back to a preview: from a trial, a pause or a take-down, or a live site that isn't billed through Stripe.
    if (action === 'preview' && (!c.stageFromBoard || s === 'preview' || (s === 'customer' && c.site.billing !== '') || !c.tracked)) return false;
    if (action === 'start' && (s === 'customer' || (s === 'trial' && c.stage.tone !== 'alert'))) return false;
    // A trial pauses; so does a customer whose payment failed (the daily check does it overnight once the 14 days end; this does it sooner).
    if (action === 'pause' && s !== 'trial' && !(s === 'customer' && c.site.billing === 'past_due')) return false;
    if (action === 'takedown' && s !== 'paused' && s !== 'trial') return false;
    if (action === 'customer' && s === 'customer') return false;
    return true;
  });
  if (shown.length === 0) return null;
  const label = { preview: 'Back to preview', start: s === 'preview' ? 'Start the free trial' : 'Restart the free trial', pause: 'Pause the site', takedown: 'Take it down', customer: c.site.billing === 'past_due' ? 'Switch back on, 14 more days' : 'Make it live' };
  const button = (action: (typeof shown)[number], cls: string) => (
    <form key={action} method="post" action="/api/publish/owner/trial">
      <input type="hidden" name="site" value={c.key} />
      <input type="hidden" name="action" value={action} />
      <button type="submit" className={cls} data-busy={BUSY[action]}>{label[action]}</button>
    </form>
  );
  const forward = (['start', 'customer', 'preview'] as const).filter((a) => shown.includes(a));
  const stop = shown.filter((a) => a === 'pause' || a === 'takedown');
  if (only === 'stop') {
    return stop.length === 0 ? null : (
      <details className={styles.panel}>
        <summary>Pause or take down</summary>
        <p className={ui.help}>The site shows “this preview has ended” within a minute. Nothing is deleted, and it can come back.</p>
        <div className={styles.forward}>{stop.map((a) => button(a, ui.danger))}</div>
      </details>
    );
  }
  return forward.length === 0 ? null : <div className={styles.forward}>{forward.map((a) => button(a, a === 'preview' ? `${ui.ghost} ${styles.quietAction}` : `${ui.secondary} ${styles.control}`))}</div>;
}

function SiteCard({ c, row, reach, saved, did, stripe, made, first, error, typedAmount }: { c: TrialCard; row?: OwnerSiteRow; reach: Reach; saved?: string; did?: string; stripe: 'test' | 'live' | null; made?: MadeLink; first?: boolean; error?: string | null; typedAmount?: string }) {
  const host = c.url.replace(/^https:\/\//, '');
  // The board's one filled button: Copy message on the most urgent card, unless a Stripe link was just made (then Copy link leads).
  const lead = Boolean(first) && !made && !error;
  const justMade = Boolean(made && made.site === c.key);
  const savedHere = saved === c.key;
  const savedDetails = savedHere && (!did || did === 'save');
  const finished = savedHere && did && did !== 'save' ? finishLine(c, did) : '';
  const domainError = error && did?.startsWith('domain_') ? error : null;
  const stageError = error && did === 'password' ? error : error && did && did !== 'save' && !domainError ? `${ACTION_NAME[did] ?? 'That change'} didn’t go through for ${c.site.client || c.name}: it couldn’t be saved just now. Nothing changed. Press it again below; if it keeps failing, try in a few minutes.` : '';
  const detailsError = error && did === 'save' ? 'Client details weren’t saved. Check the editor login email (like name@example.com) and try again.' : '';
  const billingError = error && !did ? error : null;
  // A card that needs a look shows its message first, open, before its stage buttons.
  const urgent = needsLook(c) && !justMade;
  const sent = messageSent(c.site, c.stage);
  // Once its message is marked sent, the stage's "Send the …" step is done: the rest of the line still stands.
  const next = sent ? c.stage.next.replace(/\s*Send the [^.]*\.\s*/g, ' ').trim() : c.stage.next;
  // The setup fee is asked under its note as well as in Billing (one form, `setup-<key>`), while the note still has its blank.
  const invoiceHere = !c.site.setupPaid && Boolean(c.message?.includes('[invoice link]'));
  const planLine = [
    c.site.plan ? `${HOSTING_NAME[c.site.plan]}, $${HOSTING_MONTHLY[c.site.plan]} a month` : 'No plan chosen yet',
    c.site.setupPaid ? 'setup fee paid' : 'setup fee not paid',
    (BILLING_LABEL[c.site.billing] ?? c.site.billing).toLowerCase(),
  ].join(' · ');
  // A stage change that names the message as its next step opens it.
  const messagePanel = <MessagePanel c={c} stripe={stripe} lead={lead} sent={sent} invoiceHere={invoiceHere} typedAmount={typedAmount} open={lead || urgent || (savedHere && (did === 'start' || did === 'customer'))} />;
  if (!c.tracked) {
    return (
      <li id={`site-${c.key}`} className={styles.site}>
        <div className={styles.siteHead}>
          <div className={styles.siteId}>
            <span className={styles.siteName}>{c.name}</span>
            <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{host}</a>
          </div>
          <div className={styles.siteTools}>
            <span className={styles.reach} data-reach={reach}>{REACH[reach]}</span>
            <OpenAdmin row={row} url={c.url} />
          </div>
        </div>
        <form method="post" action="/api/publish/owner/trial" className={styles.actions}>
          <input type="hidden" name="site" value={c.key} />
          <input type="hidden" name="action" value="track" />
          <button type="submit" className={ui.secondary}>Track this site</button>
        </form>
      </li>
    );
  }
  return (
    <li id={`site-${c.key}`} className={styles.site} data-tone={c.stage.tone}>
      <div className={styles.siteHead}>
        <div className={styles.siteId}>
          <span className={styles.siteName}>{c.site.client || c.name}</span>
          <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{host}</a>
        </div>
        <div className={styles.siteTools}>
          <span className={styles.stage} data-tone={c.stage.tone}>
            {c.site.status === 'trial' || c.site.status === 'customer' ? `${STATUS_LABEL[c.site.status]} · ${c.stage.label}` : c.stage.label}
          </span>
          <span className={styles.reach} data-reach={reach}>{REACH[reach]}</span>
          <OpenAdmin row={row} url={c.url} />
        </div>
      </div>
      {/* The finish line sits at the card's top, where the page lands after a press (the sticky header clears it). */}
      {finished && <p className={styles.note} data-kind="ok" role="status">✓ {finished}</p>}
      {savedDetails && <p className={styles.note} data-kind="ok" role="status">✓ Saved {c.site.client || c.name}’s client details.</p>}
      {stageError && <p className={styles.note} data-kind="alert" role="alert">{stageError}</p>}
      {next && <p className={styles.next}>{next}</p>}
      {sent && c.site.messageSentAt && <p className={styles.sentLine}>✓ {sentName(c)} {longDate(c.site.messageSentAt)}.</p>}
      <Steps c={c} />
      <dl className={styles.facts}>
        {c.site.status !== 'customer' && (
          <>
            <dt>Editor login</dt>
            <dd>{c.email}</dd>
            {(c.password || c.site.status === 'preview' || c.site.status === 'trial') && <dt>Password</dt>}
            {(c.password || c.site.status === 'preview' || c.site.status === 'trial') && <dd>
              {c.password ? (
                <span className={styles.secret}>
                  <code id={`pw-${c.key}`}>{c.password}</code>
                  <CopyButton text={c.password} targetId={`pw-${c.key}`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
                </span>
              ) : (
                <span>None kept yet.</span>
              )}
              {c.stageFromBoard && !c.provisioned && c.site.status !== 'taken_down' && (
                <form method="post" action="/api/publish/owner/preview-password" className={styles.pwForm}>
                  <input type="hidden" name="site" value={c.key} />
                  <button type="submit" className={`${ui.secondary} ${styles.small}`} data-busy={BUSY.password}>{c.password ? 'Make a new password' : 'Make a password'}</button>
                  {c.password && <span>The old one stops working.</span>}
                </form>
              )}
            </dd>}
          </>
        )}
        {c.endsOn && (
          <>
            <dt>Trial ends</dt>
            <dd>{c.endsOn}</dd>
          </>
        )}
        {c.setup !== undefined && (
          <>
            <dt>Their setup</dt>
            <dd>{c.setup === null ? 'Couldn’t read just now' : `${c.setup.stepsDone} of ${c.setup.steps} steps, ${c.setup.answered} of ${c.setup.questions} questions answered`}</dd>
          </>
        )}
        {c.visits !== undefined && (
          <>
            <dt>Visits</dt>
            <dd>{c.visits === null ? 'Couldn’t read just now' : `${c.visits} in the last 30 days`}</dd>
          </>
        )}
      </dl>
      {urgent && c.message && <div className={styles.panels}>{messagePanel}</div>}
      <StageActions c={c} only="forward" />
      <div className={styles.panels}>
        {!urgent && messagePanel}
        <details className={styles.panel} open={Boolean(justMade || billingError || savedDetails || detailsError)}>
          <summary>Client and billing</summary>
          <p className={styles.summaryLine}>{planLine}</p>
          {/* Always Billing first (where a just-made link or a billing error shows), then the client's details. */}
          <h4 className={styles.subTitle}>Billing</h4>
          <Billing c={c} stripe={stripe} made={made} error={billingError} typedAmount={typedAmount} twin={invoiceHere && stripe !== null} />
          <h4 className={styles.subTitle}>Client details</h4>
          {detailsError && <p className={styles.note} data-kind="alert" role="alert">{detailsError}</p>}
          <ClientForm c={c} saved={savedDetails ? saved : undefined} />
        </details>
        {c.domain !== undefined && <DomainPanel c={c} error={domainError} open={Boolean(domainError || (savedHere && did?.startsWith('domain_')))} />}
        <StageActions c={c} only="stop" />
      </div>
    </li>
  );
}

/** Pending, Verified, or In use: where a site's own domain stands. */
const domainState = (d: SiteDomain) => (d.status !== 'verified' ? 'Pending' : d.inUseAt ? 'In use' : 'Verified');

/**
 * A site's own domain (lib/custom-domains.ts): the field to add one, then the records the client adds at their registrar
 * (the CNAME to our fallback origin and the TXT records Cloudflare returned, never made up), where it stands, Check now
 * and, apart, Remove. The board checks a pending domain every minute on its own (each time it loads).
 */
function DomainPanel({ c, error, open }: { c: TrialCard; error: string | null; open: boolean }) {
  const d = c.domain;
  const home = c.url.replace(/^https:\/\//, '');
  const name = c.site.client || c.name;
  const form = (action: 'add' | 'check' | 'remove', body: React.ReactNode, cls?: string) => (
    <form method="post" action="/api/publish/owner/domain" className={cls}>
      <input type="hidden" name="site" value={c.key} />
      <input type="hidden" name="action" value={action} />
      {body}
    </form>
  );
  return (
    <details className={styles.panel} open={open}>
      <summary>
        Own domain
        {d && <span className={styles.domainState} data-state={d.status !== 'verified' ? 'pending' : d.inUseAt ? 'use' : 'verified'}>{domainState(d)}</span>}
      </summary>
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      <h4 className={styles.subTitle}>Website address</h4>
      {!d ? (
        form(
          'add',
          <>
            <label className={ui.field}>
              <span className={ui.label}>{name}’s domain</span>
              <input className={ui.input} name="hostname" placeholder="www.example.com" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} required disabled={!c.domainReady} />
            </label>
            <p className={ui.help}>
              Usually the www address. A bare domain (example.com) needs a DNS host that can point the bare name with CNAME flattening or an ALIAS record (Cloudflare, Namecheap, Porkbun and others can); otherwise use www.
              {c.domainReady ? '' : ' Not set up yet: publiSH’s Cloudflare token and zone aren’t set.'}
            </p>
            <div className={styles.saveRow}>
              <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={BUSY.domain_add} disabled={!c.domainReady}>Add the domain</button>
            </div>
          </>,
          styles.fields
        )
      ) : (
        <>
          <p className={styles.domainLine}>
            <code>{d.hostname}</code>
            {d.checkedAt && <span>Checked {new Date(d.checkedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })}</span>}
          </p>
          {d.inUseAt && d.status !== 'verified' ? (
            <p className={styles.note} data-kind="alert">Not working: in use since {longDate(d.inUseAt)}, but Cloudflare no longer verifies it, so the site is back at {home} for now. Ask {name} to check the records below; once Cloudflare sees them again, the domain is the address again by itself.</p>
          ) : d.inUseAt ? (
            <p className={styles.note} data-kind="ok">✓ In use since {longDate(d.inUseAt)}: the site’s address is https://{d.hostname}, and {home} sends visitors there. Signing in stays on {home}.</p>
          ) : d.status === 'verified' ? (
            <p className={styles.note} data-kind="ok">✓ Verified. It becomes the site’s address the first time the site is live; until then it sends visitors to {home}.</p>
          ) : (
            <p className={ui.help}>Ask {name} to add these records where their domain’s DNS is kept (usually where they bought it). This board checks every minute; it turns Verified once Cloudflare sees them, often within minutes, sometimes a few hours. If their DNS is on Cloudflare, the CNAME must be “DNS only” (grey cloud).</p>
          )}
          {d.problem && d.status === 'pending' && <p className={styles.note} data-kind="warn">Cloudflare says: “{d.problem}”</p>}
          <ul className={styles.records} aria-label={`DNS records for ${d.hostname}`}>
            {d.records.map((r, i) => (
              <li key={`${r.type}-${i}`} className={styles.record}>
                <span className={styles.recordType}>{r.type}</span>
                <span className={styles.recordPart}>
                  <span className={ui.label}>Name</span>
                  <code id={`dns-${c.key}-${i}-name`}>{r.name}</code>
                  <CopyButton text={r.name} targetId={`dns-${c.key}-${i}-name`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
                </span>
                <span className={styles.recordPart}>
                  <span className={ui.label}>{r.type === 'CNAME' ? 'Points to' : 'Value'}</span>
                  <code id={`dns-${c.key}-${i}-value`}>{r.value}</code>
                  <CopyButton text={r.value} targetId={`dns-${c.key}-${i}-value`} className={`${ui.secondary} ${styles.small}`}>Copy</CopyButton>
                </span>
              </li>
            ))}
          </ul>
          <p className={ui.help}>
            Some DNS hosts want only the part before the domain as the name ({looksBare(d.hostname) ? '“@” for the bare domain' : `“${d.hostname.split('.')[0]}” here`}). Keep every record in place after it verifies.
            {looksBare(d.hostname) ? ` A bare domain needs CNAME flattening or an ALIAS record to ${FALLBACK_ORIGIN}.` : ''}
          </p>
          <div className={styles.domainActions}>
            {form('check', <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={BUSY.domain_check}>Check now</button>)}
            {form('remove', <button type="submit" className={ui.danger} data-busy={BUSY.domain_remove}>Remove the domain</button>, styles.stop)}
          </div>
        </>
      )}
      {/* Room for the client's mailbox records (MX, SPF, DKIM, DMARC) under their own heading, a later step. */}
    </details>
  );
}

/** A card's message to send, with what is still to fill in and, for a card link, the button that makes it. */
function MessagePanel({ c, stripe, lead, open, sent, invoiceHere, typedAmount }: { c: TrialCard; stripe: 'test' | 'live' | null; lead: boolean; open: boolean; sent: boolean; invoiceHere: boolean; typedAmount?: string }) {
  if (!c.message) return null;
  // Placeholders the owner still has to fill in before sending, named in one line.
  const blanks = Array.from(new Set(c.message.match(/\[(password|amount|invoice link|card link)\]/g) ?? []));
  return (
          <details className={styles.panel} open={open}>
            <summary>{c.messageTitle}</summary>
            <textarea id={`msg-${c.key}`} className={`${ui.textarea} ${styles.messageBox}`} readOnly rows={8} defaultValue={c.message} />
            {blanks.length > 0 && (
              <p className={styles.note} data-kind="warn">Still to fill in before you send: {blanks.join(', ')}.{blanks.includes('[amount]') ? ' [amount] is the setup fee you agreed.' : ''}{blanks.includes('[invoice link]') ? ' [invoice link] fills in by itself when you create the setup invoice.' : ''}</p>
            )}
            <div className={styles.messageActions}>
              <CopyButton text={c.message} targetId={`msg-${c.key}`} className={lead ? ui.primary : ui.secondary} remember>Copy message</CopyButton>
              {/* Saved on the board (not this browser): the site leaves "needs a look" until the stage or the message changes. */}
              {sent && c.site.messageSentAt ? (
                <span className={styles.sentMark}>✓ Sent {longDate(c.site.messageSentAt)}</span>
              ) : (
                <form method="post" action="/api/publish/owner/trial">
                  <input type="hidden" name="site" value={c.key} />
                  <input type="hidden" name="action" value="sent" />
                  <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy="Saving…">Mark as sent</button>
                </form>
              )}
            </div>
            {invoiceHere && (
              // The blank filled where it is: the same setup-invoice form as Billing's (`setup-<key>`), joined by its id.
              <div className={styles.invoiceJob}>
                {stripe !== null && (
                  <label className={`${ui.field} ${styles.invoiceAmount}`}>
                    <span className={ui.label}>Setup fee</span>
                    <AmountField form={`setup-${c.key}`} required={false} initial={typedAmount ?? ''} invalid={typedAmount !== undefined} className={ui.input} hintClass={styles.fieldHint} moneyClass={ui.money} />
                  </label>
                )}
                <button type="submit" form={`setup-${c.key}`} className={`${ui.secondary} ${styles.control}`} disabled={stripe === null} data-busy="Asking Stripe…">Create setup invoice</button>
                <div className={ui.help}>{stripe === null ? <>Needs Stripe connected first. <ConnectStripe /></> : `It goes into [invoice link] above by itself.${c.site.stripeCustomerId ? '' : ' Stripe also needs their email for receipts, under Client and billing.'}`}</div>
              </div>
            )}
            {blanks.includes('[card link]') && (
              <form method="post" action="/api/publish/owner/billing" className={styles.inline}>
                <input type="hidden" name="site" value={c.key} />
                <input type="hidden" name="action" value="card_link" />
                <button type="submit" className={`${ui.secondary} ${styles.control}`} disabled={stripe === null || !c.site.stripeCustomerId}>Make the card link</button>
                <div className={ui.help}>{stripe === null ? <>Needs Stripe connected first. <ConnectStripe /></> : 'It goes into [card link] above by itself.'}</div>
              </form>
            )}
          </details>
  );
}

/** Client name, editor login, plan, setup fee and notes: the record the board keeps for a site. */
function ClientForm({ c, saved }: { c: TrialCard; saved?: string }) {
  return (
          <form method="post" action="/api/publish/owner/trial" className={styles.fields}>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="save" />
            <div className={ui.two}>
              <label className={ui.field}><span className={ui.label}>Client name</span><input className={ui.input} name="client" defaultValue={c.site.client} maxLength={120} /></label>
              <label className={ui.field}><span className={ui.label}>Editor login email</span><input className={ui.input} name="editor_email" type="email" defaultValue={c.site.editorEmail} placeholder={c.email} maxLength={254} /></label>
            </div>
            <label className={ui.field}>
              <span className={ui.label}>Plan</span>
              <select className={ui.select} name="plan" defaultValue={c.site.plan}>
                <option value="">None yet</option>
                <option value="site">Site, ${HOSTING_MONTHLY.site} a month</option>
                <option value="shop">Shop, ${HOSTING_MONTHLY.shop} a month</option>
              </select>
            </label>
            <label className={styles.check}><input type="checkbox" name="setup_paid" defaultChecked={c.site.setupPaid} /> Setup fee paid</label>
            <label className={ui.field}><span className={ui.label}>Notes</span><textarea className={ui.textarea} name="notes" rows={3} defaultValue={c.site.notes} maxLength={2000} /></label>
            <div className={styles.saveRow}>
              <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy="Saving…">Save</button>
              {/* Said once to a screen reader, by the line at the card's top; this one is for the eye, beside Save. */}
              {saved === c.key && <span className={styles.note} data-kind="ok">Saved {c.site.client || c.name}’s client details.</span>}
            </div>
          </form>
  );
}

export function OwnerSites({ owner, rows, reach, error, errorSite, typedAmount, did, cards = [], saved, stripe = null, made, extra }: { owner: OwnerSession; rows: OwnerSiteRow[]; reach: Reach[]; error: string | null; /** What was pressed (the route says), for the finish line or the error on that card. */ did?: string; /** The site a billing error belongs to: it shows in that card's Billing. */ errorSite?: string; /** A setup fee the route refused, put back in its field. */ typedAmount?: string; cards?: TrialCard[]; saved?: string; stripe?: 'test' | 'live' | null; made?: MadeLink ; /** The invite-only intake board (components/owner/JoinBoard.tsx), shown under the stage groups. */ extra?: React.ReactNode }) {
  // Each card's own address row (live address first), for its reachability and its Open admin.
  const rowFor = (c: TrialCard) => {
    const i = rows.findIndex((r) => r.url.replace(/\/$/, '') === c.url);
    const j = i >= 0 ? i : rows.findIndex((r) => r.key === c.key);
    return { row: rows[j], reach: (reach[j] ?? 'unknown') as Reach };
  };
  const onCards = new Set(cards.map((c) => rowFor(c).row?.url));
  const others = rows.map((r, i) => ({ r, reach: (reach[i] ?? 'unknown') as Reach })).filter((x) => !onCards.has(x.r.url));
  const rank = (c: TrialCard) => (!needsLook(c) ? 2 : c.stage.tone === 'alert' ? 0 : 1);
  const groups = GROUPS.map((g) => ({ ...g, cards: cards.filter((c) => groupOf(c) === g.status).sort((a, b) => rank(a) - rank(b)) }));
  const attention = cards.filter(needsLook).sort((a, b) => rank(a) - rank(b));
  const firstKey = attention[0]?.key;
  const anyBoard = cards.some((c) => c.stageFromBoard);
  return (
    <Frame owner={owner}>
      <BoardKeys />
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Hosted sites</h1>
        <p className={ui.sub}>Signed in as {owner.name || owner.email}. <Link href="/admin/marketing" className={styles.quietAction}>Marketing →</Link> <Link href="/admin/notes" className={styles.quietAction}>Notes →</Link></p>
      </div>
      {error && !cards.some((c) => c.key === errorSite) && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {error && cards.some((c) => c.key === errorSite) && (
        <p className={styles.note} data-kind="alert" role="status">
          {did ? <>{ACTION_NAME[did] ?? 'That change'} didn’t go through for </> : <>Billing for </>}<a href={`#site-${errorSite}`}>{cards.find((c) => c.key === errorSite)?.site.client || cards.find((c) => c.key === errorSite)?.name}</a>{did?.startsWith('domain_') ? <>: nothing changed. <a href={`#site-${errorSite}`}>See why under its Own domain</a>.</> : did ? <>: it couldn’t be saved just now, and nothing changed. <a href={`#site-${errorSite}`}>Try it again on its card</a>.</> : <> didn’t go through. {error} <a href={`#site-${errorSite}`}>Open its Billing</a>.</>}
        </p>
      )}
      {cards.length === 0 ? (
        <div className={ui.empty}>
          <p>No hosted sites yet.</p>
          <p className={ui.help}>A client site shows here, as a preview, as soon as it is set up on publiSH.</p>
          <details className={styles.howto}>
            <summary>How to add the first site</summary>
            <p className={ui.help}>Run <code>node scripts/new-site.mjs</code> in publiSH and answer its questions; the new site appears here as a preview to send.</p>
          </details>
        </div>
      ) : (
        <>
          <nav aria-label="Sites by stage" className={styles.overview}>
            {groups.filter((g) => g.status !== 'untracked' || g.cards.length > 0).map((g) => (
              <a key={g.status} href={`#stage-${g.status}`} className={styles.tile} data-stage={g.status} data-empty={g.cards.length === 0 || undefined}>
                <span className={styles.tileCount}>{g.cards.length}</span>
                <span className={styles.tileLabel}>{g.tile} <span aria-hidden="true">→</span></span>
              </a>
            ))}
          </nav>
          {attention.length > 0 && (
            <p className={styles.note} data-kind="warn" role="status">
              {attention.length === 1 ? '1 site needs a look: ' : `${attention.length} sites need a look: `}
              {attention.map((c, i) => (
                <span key={c.key}>
                  {i > 0 && ', '}
                  <a href={`#site-${c.key}`}>{c.site.client || c.name}</a>
                </span>
              ))}
              .
            </p>
          )}
          {stripe === null && (
            <div className={styles.quiet}>
              Billing is off: Stripe isn’t connected yet, so invoices and subscription links can’t be made. <ConnectStripe />
            </div>
          )}
          {anyBoard && (
            <details className={styles.legend}>
              <summary>What the stages mean</summary>
              <p>
                <strong>Preview</strong>: hidden from search, some parts held back. <strong>Free trial</strong>: findable, visits counted, two months free. <strong>Live</strong>:
                everything on. A site follows a stage change within a minute or two; nothing is ever deleted.
              </p>
            </details>
          )}
          {groups.filter((g) => g.cards.length > 0).map((g) => (
            <section key={g.status} id={`stage-${g.status}`} aria-labelledby={`stage-${g.status}-title`} className={styles.group}>
              <h2 id={`stage-${g.status}-title`} className={styles.groupTitle}>
                {g.title} <span className={styles.groupCount}>{g.cards.length}</span>
              </h2>
              <ul className={styles.list}>
                {g.cards.map((c) => {
                  const { row, reach: r } = rowFor(c);
                  return <SiteCard key={c.key} c={c} row={row} reach={r} saved={saved} stripe={stripe} made={made} first={c.key === firstKey} error={c.key === errorSite ? error : null} did={c.key === errorSite || c.key === saved ? did : undefined} typedAmount={c.key === errorSite ? typedAmount : undefined} />;
                })}
              </ul>
            </section>
          ))}
        </>
      )}
      {extra}
      {others.length > 0 && (
        <details className={styles.staging}>
          <summary>Staging copies ({others.length})</summary>
          <ul className={styles.list}>
            {others.map(({ r, reach: rr }) => (
              <li key={r.url} className={styles.row}>
                <div className={styles.siteId}>
                  <span className={styles.siteName}>{r.name}</span>
                  <a className={styles.address} href={r.url} target="_blank" rel="noreferrer">{r.url.replace(/^https:\/\//, '')}</a>
                </div>
                <span className={styles.reach} data-reach={rr}>{REACH[rr]}</span>
                <OpenAdmin row={r} url={r.url} />
              </li>
            ))}
          </ul>
          <p className={ui.help}>Staging copies open with their own LeftHandDev sign-in.</p>
        </details>
      )}
    </Frame>
  );
}
