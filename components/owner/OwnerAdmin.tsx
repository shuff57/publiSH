import { needsHostedApproval, type LaunchReadiness } from '@/lib/launch-readiness';
import Link from 'next/link';
import Wordmark from '@/components/showcase/Wordmark';
import { ADMIN_THEME, themeCss } from '@/lib/site-theme';
import { LHD_SWITCHER } from '@/lib/showcase';
import type { OwnerSession } from '@/lib/publish-owner';
import type { OwnerSiteRow, Reach } from '@/lib/publish-owner-sites';
import { HOSTING_NAME, SETUP_FEE, planMonthlyLabel } from '@/lib/hosting-plans';
import { STATUSES, longDate, messageSent, monthDay, type HostedSite, type Stage } from '@/lib/trials';
import { possessive } from '@/lib/owner-input';
import CopyButton from './CopyButton';
import MessagePreview from './MessagePreview';
import SecretValue from './SecretValue';
import LaunchChecks from './LaunchChecks';
import ReceiptEmail from './ReceiptEmail';
import AmountField from './AmountField';
import BoardKeys from './BoardKeys';
import ReachStatus, { ReachCard, ReachDetail, ReachHelp } from './ReachStatus';
import { previewEmail } from '@/lib/preview';
import { FALLBACK_ORIGIN, looksBare, type SiteDomain } from '@/lib/custom-domains';
import type { SiteMail } from '@/lib/site-mail';
import MailboxPanel, { MAIL_BUSY } from './MailboxPanel';
import SearchPanel, { SEARCH_BUSY, type SearchView } from './SearchPanel';
import DomainField from './DomainField';
import shell from '@/app/(admin)/admin/admin-layout.module.css';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';
import type { signInLine } from '@/lib/sign-in-status';
type SignInLineValue = NonNullable<ReturnType<typeof signInLine>>;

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
  launch_unavailable: 'The site’s launch checks could not be read. Check that the preview is reachable, then try again.',
  launch_scoped: 'Launch checks were skipped because this site is outside the configured test scope. Nothing changed.',
  launch_no_contact: 'Add a public contact form or email address before going live.',
  launch_contact_unconfirmed: 'Test the site’s contact method and confirm it works before going live.',
  launch_domain_unconfirmed: 'Verify the client’s domain or confirm they approved launching at the hosted address.',
  trial_failed: 'That change was not saved. Check the email address and try again.',
  trial_scoped: 'That action is disabled while the test scope is on. Nothing changed.',
  billing_scoped: 'Billing is disabled while the test scope is on. Nothing changed.',
  domain_scoped: 'Domain changes are disabled while the test scope is on. Nothing changed.',
  search_scoped: 'Search Console actions are disabled while the test scope is on. Nothing changed.',
  mail_scoped: 'Mailbox actions are disabled while the test scope is on. Nothing changed.',
  billing_off: 'Stripe is not connected yet, so no billing link can be made. It needs the Stripe key set on publiSH’s Worker.',
  billing_failed: 'Stripe could not make that. Nothing was charged or sent.',
  billing_email: 'Stripe needs the customer’s own email address for receipts (not the preview login). Add it in Billing, like name@example.com.',
  billing_amount: 'That setup fee wasn’t read as dollars. It’s back in its box: write it like 250 or 1,500.50.',
  billing_nocustomer: 'There is no Stripe customer for this site yet: make a setup invoice or a subscription link first.',
  billing_addons: 'Saved. But Stripe didn’t take the change to this client’s add-on charges just now: press “Bill now” on the Marketing tab to try again.',
  billing_live: 'This site already has a live subscription on Stripe, so no second link was made. Change or cancel that one in Stripe instead.',
  password_failed: 'The site didn’t make a password just now. Nothing changed; the old password still works. Try again in a minute.',
  password_scoped: 'This site is outside the configured test scope. Nothing changed.',
  password_off: 'Making passwords isn’t set up on publiSH yet (its keys aren’t set). Nothing changed.',
  password_not_preview: 'Only a preview or trial keeps a password on the board. A customer signs in with their own LeftHandDev login.',
  password_other_login: 'This card names a different editor login, so the site’s preview password would be shown next to the wrong email. Nothing changed.',
  password_limited: 'That site has made a few passwords already. Wait a few minutes, then try again.',
  domain_bad: 'That doesn’t look like a web address, so nothing was added. Write it like www.example.com or example.com, without spaces.',
  domain_own: 'That is one of our own addresses (lefthanddev.com, workers.dev), not the client’s domain.',
  domain_taken: 'Another site on the board has that domain already. Remove it there first.',
  domain_has: 'This site has a domain already. Remove it first to connect a different one.',
  domain_cloudflare: 'Cloudflare already holds that domain for another site or account, so it wasn’t added. Nothing changed.',
  domain_failed: 'Cloudflare didn’t answer just now. Nothing changed. Try again in a minute.',
  domain_refused: 'Cloudflare won’t accept this address. Check it’s a real domain the client owns (names like example.com are refused). Nothing changed.',
  domain_key: 'The board’s Cloudflare key isn’t allowed to do this. Nothing changed. The key needs SSL and Certificates → Edit on lefthanddev.com.',
  domain_off: 'Connecting domains isn’t set up on publiSH yet (its Cloudflare token and zone aren’t set). Nothing changed.',
  domain_none: 'This site has no domain to check. Add one first.',
  domain_search_left: 'The domain is removed, but Search Console still has their Google address as an owner. Clear it under Google Search Console.',
  domain_removing: 'The shop is switching back to its publiSH address. Domain removal will finish after the old redirects expire.',
  domain_search_owner: 'Their Google address is (or may still be) an owner of this domain in Search Console. Clear it, or press Check again, under Google Search Console first, then remove the domain. Nothing changed.',
  mail_bad: 'That wasn’t read as a mail domain. Write it like example.com, without spaces.',
  mail_own: 'That is one of our own addresses (lefthanddev.com, workers.dev), not the client’s domain.',
  mail_not_parent: 'The mail domain must be the website’s domain or the one above it (for www.example.com: example.com). Nothing changed.',
  mail_no_site_domain: 'Connect the website domain first: the mailbox lives on it or on the domain above it.',
  mail_taken: 'Another site on the board has that mail domain already. Nothing changed.',
  mail_locked: 'The mail server has records for this mail domain already, so it can’t be changed here. Removing a mailbox is its own step.',
  mail_on_server: 'The mailbox script has put this domain on the mail server, so our MX can’t be held back from here. Nothing changed. Taking the domain off the mail server is done with the mailbox script.',
  mail_none: 'This site has no mail domain yet. Save one first.',
  mail_failed: 'That didn’t go through just now. Nothing changed. Try again in a minute.',
  search_off: 'Search Console isn’t set up on publiSH yet (its Google key isn’t set). Nothing changed.',
  search_closed: 'The site isn’t open to search yet (a free trial, or a customer). Nothing was sent to Google.',
  search_no_domain: 'This site is only at its workers.dev address, which Google can’t verify by DNS. Connect its own domain first; once it is in use, get the record here.',
  search_no_record: 'Get the record first: Google gives it for the site’s current address.',
  search_no_txt: 'DNS doesn’t show the record yet. It can take a few minutes after it is added; press Check now again then.',
  search_dns: 'DNS couldn’t be asked just now. Nothing changed. Try again in a minute.',
  search_sitemap: 'The site’s sitemap doesn’t answer yet (is the site live?). The steps before it are saved; press Check now once it is.',
  search_refused: 'Google said no to that step. Check the record is exactly as shown, and that the Google key has Search Console and Site Verification on. Nothing else changed.',
  search_not_verified: 'The site isn’t verified with Google yet: press Check now until it is, then add their Google address.',
  search_taken: 'Another site on the board already has this address in Search Console, so it can’t be added twice. Nothing was sent to Google.',
  search_owner_first: 'The site’s address changed. Clear their Google address first (it is an owner of the old address), then get the record for the new one.',
  search_owners_unread: 'Google’s list of owners couldn’t be read as expected, so nothing was changed there. Try again in a minute.',
  search_not_saved: 'Google has the change, but the board couldn’t record it just now. Press Check again under Google Search Console to bring the board in line with Google.',
  search_changed: 'This changed on the board at the same time. Reload the board, and press Check again if it offers it.',
  search_owner_busy: 'Another change to their Google address is in progress. Nothing was sent; try again in a minute.',
  search_not_ours: 'Google wouldn’t show us this domain’s owners, or listed them without our account. If their record is gone from DNS we no longer verify it: Forget it here. If it is still there, check the Google key.',
  search_still_verified: 'Our record is still in their DNS, so we still verify this: use Clear instead. Nothing changed.',
  search_forget_not_now: 'Forget is only for after Google wouldn’t show us this domain’s owners. Press Clear first. Nothing changed.',
  search_release_confirm: 'Tick the box to confirm what is left behind at Google first. Nothing changed.',
  search_release_not_now: 'Release anyway is only for when Google can’t be asked for us (no Google key, or Google won’t show us the owners). Use Clear. Nothing changed.',
  search_takedown: 'Taken down. Google Search Console couldn’t take their access off yet (see its block under Own domain); it is tried again each night.',
  search_bad_google: 'That isn’t one email address yet (their Google account, like name@gmail.com). Nothing was saved.',
  search_failed: 'That didn’t go through just now. Nothing changed. Try again in a minute.',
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

const REACH: Record<Reach, string> = { up: 'Answering', down: 'Not answering', unknown: 'Couldn’t check', skipped: 'Not checked' };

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
  /** First-launch requirements. Null means they could not be read. */
  launch?: LaunchReadiness | null;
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
  /** Its included mailbox (lib/site-mail.ts): null for no mail domain yet. Kept apart from `domain`: it stays when the domain goes. */
  mail?: SiteMail | null;
  /** Google Search Console (lib/search-console.ts): its record and steps. Undefined when the site can't have a domain. */
  search?: SearchView;
  /** The one button this card fills for its Next step (cardFill). Set by the card for its parts; the page leaves it unset. */
  fill?: CardFill | null;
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
/** The progress chips' "Subscription" step is done: one rule for the chips and for the needs-a-look line (attentionOf). */
export const subscriptionDone = (s: Pick<HostedSite, 'billing' | 'stripeSubscriptionId'>) => s.billing === 'active' || (Boolean(s.stripeSubscriptionId) && s.billing !== 'canceled');

/** Why a billing button is disabled while Stripe is off: its title (said too under the stage tiles and in the card's Billing). */
const STRIPE_OFF_TITLE = 'Off until Stripe is connected; this button wakes up once it is.';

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
  // One live subscription per site: the route (app/api/publish/owner/billing) makes another link only when the site has
  // none, or its last one is neither paid up nor past due (a cancelled one, say), so this form follows the route exactly.
  const canSubscribe = !c.site.stripeSubscriptionId || (c.site.billing !== 'active' && c.site.billing !== 'past_due');
  return (
    <div className={styles.billing}>
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {off ? (
        // The reason sits where the disabled buttons are (as well as once under the stage tiles), with the same how-to fold.
        // A div: the fold is a <details>, which can't sit inside a <p>.
        <div className={ui.help} data-part="billing-off">Stripe isn’t connected yet. <ConnectStripe /></div>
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
          <button type="submit" className={ui.secondary} disabled={off} title={off ? STRIPE_OFF_TITLE : undefined} data-busy="Asking Stripe…">Create setup invoice</button>
        </form>}
        {canSubscribe && <form id={`sub-${c.key}`} method="post" action="/api/publish/owner/billing" className={styles.job}>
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
          <button type="submit" className={ui.secondary} disabled={off} title={off ? STRIPE_OFF_TITLE : undefined} data-busy="Asking Stripe…">Create subscription link</button>
        </form>}
        {has && (
          <form method="post" action="/api/publish/owner/billing" className={styles.job}>
            <h4 className={styles.jobTitle}>Their card</h4>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="card_link" />
            <p className={ui.help}>Stripe’s page where they change their card or cancel. It needs the customer portal switched on once in Stripe’s dashboard.</p>
            <button type="submit" className={ui.secondary} disabled={off} title={off ? STRIPE_OFF_TITLE : undefined} data-busy="Asking Stripe…">Card-update link</button>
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
  { status: 'untracked', title: 'Not tracked yet', tile: 'Not tracked yet' },
];
const groupOf = (c: TrialCard) => (c.tracked ? c.site.status : 'untracked');
// A message the owner marked as sent takes the card off the list until the stage or the message changes (lib/trials.ts messageSent).

/** The card's Next step is its message: there is one, it isn't marked sent, and the stage has a next step to name. */
const nextIsMessage = (c: TrialCard) => c.tracked && Boolean(c.message) && !messageSent(c.site, c.stage) && c.stage.next !== '';

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const MESSAGE_REASON: Record<string, (c: TrialCard) => string> = {
  invite: (c) => (c.site.status === 'preview' ? 'preview not sent' : 'message not sent'),
  reminder: (c) => `${lower(c.stage.label)}, reminder not sent`,
  ended: () => 'trial ended, note not sent',
  setup: () => 'setup fee not paid, note not sent',
  payment: () => 'payment failed, reminder not sent',
};

/**
 * Why a site needs the owner, in a few plain words, from what the board already holds for it (no new server calls):
 * a message not sent (a preview not yet sent too), a stage that is warning, a client who answered every setup
 * question, launch checks that could not be read, a paused site. Empty: nothing is waiting on the owner. The
 * board has no record of the owner having looked at a client's answers, so that reason stays until the site moves on.
 */
export function attentionOf(c: TrialCard): string[] {
  if (!c.tracked) return [];
  const s = c.site;
  const warning = c.stage.tone === 'alert' || c.stage.tone === 'warn';
  const out: string[] = [];
  if (c.message && !messageSent(s, c.stage) && (warning || s.status === 'preview')) out.push((MESSAGE_REASON[c.stage.message ?? 'invite'] ?? MESSAGE_REASON.invite)(c));
  else if (warning && !c.message) out.push(lower(c.stage.label));
  // A failed payment stays on the list after its reminder is sent: the money is still owed.
  else if (s.billing === 'past_due' && s.status === 'customer') out.push('payment failed');
  // A live site whose only step left is the owner's subscription (the setup fee is paid): the card's own Next step, so the
  // board names it too ("no subscription yet", "subscription cancelled"). The same rule as the progress chips' (subscriptionDone).
  else if (s.status === 'customer' && s.setupPaid && !subscriptionDone(s)) out.push(lower(BILLING_LABEL[s.billing] ?? s.billing));
  else if (s.status === 'paused' && s.billing !== 'canceled') out.push('paused');
  // Sent, but the free trial is not started: the card's own Next step, so the board agrees with it.
  else if (s.status === 'preview' && c.message && messageSent(s, c.stage)) out.push('preview sent, trial not started');
  const early = s.status === 'preview' || s.status === 'trial';
  if (early && c.setup && c.setup.questions > 0 && c.setup.answered >= c.setup.questions) out.push(`answered all ${c.setup.questions} setup questions`);
  if (early && c.launch === null) out.push('launch checks couldn’t be read');
  return out;
}
const needsLook = (c: TrialCard) => attentionOf(c).length > 0;
/** The one button that moves a card to its Next step, if it has one: copy the message, or start the free trial. */
const fillOf = (c: TrialCard): 'copy' | 'start' | null => (nextIsMessage(c) ? 'copy' : c.tracked && c.site.status === 'preview' ? 'start' : null);

/** Placeholders a message still holds for the owner to fill in before sending, each named once. */
const blanksOf = (message: string | null) => Array.from(new Set(message?.match(/\[(password|amount|invoice link|card link)\]/g) ?? []));
/** The card shows Make a (new) password: a preview, trial or paused site that takes its stage from the board. */
const makesPassword = (c: TrialCard) =>
  Boolean(c.stageFromBoard) && c.site.status !== 'customer' && c.site.status !== 'taken_down' && Boolean(c.password || c.site.status === 'preview' || c.site.status === 'trial');

/** Which of a card's buttons is filled: the one for its Next step (see cardFill). */
export type CardFill = 'copy' | 'password' | 'invoice' | 'card' | 'start';
/**
 * Every card fills exactly one button, the one for its current Next step, and every other one is outlined. When the step is
 * the message: while it still has a blank that a button on the card fills in (Make a password for [password], Create setup
 * invoice for [invoice link], Make the card link for [card link], each only while it can be pressed), that button; once
 * nothing is left that the card can fill, Copy message (which asks once if a blank remains, like the owner's own [amount]).
 * A sent preview fills Start the free trial. Null when the card's Next step has no button (a healthy trial or live site).
 */
export function cardFill(c: TrialCard, stripe: 'test' | 'live' | null): CardFill | null {
  if (!c.tracked) return null;
  if (nextIsMessage(c)) {
    const blanks = blanksOf(c.message);
    // A kept password is put in by the board itself, so [password] is for one not made yet.
    if (blanks.includes('[password]') && !c.password && makesPassword(c)) return 'password';
    if (blanks.includes('[invoice link]') && !c.site.setupPaid && stripe !== null) return 'invoice';
    if (blanks.includes('[card link]') && stripe !== null && Boolean(c.site.stripeCustomerId)) return 'card';
    return 'copy';
  }
  return c.site.status === 'preview' && stageButtons(c).includes('start') ? 'start' : null;
}

/** Make a password (or a new one): posts the site key only. Filled when it is the card's Next step (in the message's note). */
function PasswordForm({ c, filled = false }: { c: TrialCard; filled?: boolean }) {
  return (
    <form method="post" action="/api/publish/owner/preview-password" className={styles.pwForm}>
      <input type="hidden" name="site" value={c.key} />
      {c.password && <span>Need a different one? Making a new password means the old one stops working.</span>}
      <button type="submit" className={filled ? ui.primary : `${ui.secondary} ${styles.small}`} data-busy={BUSY.password}>{c.password ? 'Make a new password' : 'Make a password'}</button>
    </form>
  );
}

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

const BUSY: Record<string, string> = { ...MAIL_BUSY, ...SEARCH_BUSY, domain_add: 'Adding the domain…', domain_check: 'Checking…', domain_remove: 'Removing…', password: 'Making a password…', preview: 'Moving back…', start: 'Starting the trial…', customer: 'Making it live…', pause: 'Pausing…', takedown: 'Taking it down…' };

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
    case 'sent': {
      // Marking a message sent takes away that reason only; another one (unreadable checks, a paused site) keeps the card listed.
      const left = attentionOf(c);
      return `${name}: ${sentName(c).toLowerCase()}, noted. ${left.length === 0 ? 'It’s off the needs-a-look list until the stage or the message changes.' : `It stays on the needs-a-look list for another reason: ${left.join(' and ')}.`}`;
    }
    case 'domain_add':
      return c.domain ? `${name}: ${c.domain.hostname} added. Next: send the client the records under Own domain.` : '';
    case 'domain_check':
      return c.domain ? `${name}: ${c.domain.hostname} checked: ${domainState(c.domain).toLowerCase()}.` : '';
    case 'domain_remove':
      return `${name}: the domain is removed. The site is at its lefthanddev address only.${c.mail ? ` Mail on ${c.mail.mailDomain} is not changed.` : ''}`;
    case 'mail_save':
      return c.mail ? `${name}: mail domain ${c.mail.mailDomain} saved. Next: look at where their mail goes today, then run the mailbox script on the setup call.` : '';
    case 'mail_move':
      return `${name}: Move their mail here, ticked. Our MX record is under Mailbox now.`;
    case 'mail_hold':
      return `${name}: our MX record is held back again.`;
    case 'mail_check':
      return c.mail ? `${name}: ${c.mail.mailDomain} looked up.` : '';
    case 'search_start':
      return c.search?.row?.token ? `${name}: Google’s record for ${c.search.row.property} is under Google Search Console. Next: put it in DNS, then press Check now.` : '';
    case 'search_release':
      return `${name}: Search Console released anyway. What was left at Google is in the board’s records; take it off by hand (RUNBOOK §16).`;
    case 'search_forget':
      return `${name}: the board no longer keeps their Google address (we no longer verify this, so their access through us has ended).`;
    case 'search_owner':
      if (c.search?.row && !c.search.row.verifiedAt && !c.search.row.clientGoogle) return `${name}: our record is gone from their DNS, so we no longer verify this and their access through us has ended. The board no longer keeps their address.`;
      return c.search?.row?.clientGoogle ? `${name}: ${c.search.row.clientGoogle} can open it in their own Search Console once they add the domain there.` : `${name}: their Google address is taken off Search Console.`;
    case 'search_recheck':
      return c.search?.row && (c.search.row.ownerUnsure || (c.search.row.clientGoogle && !c.search.row.ownerAt)) ? `${name}: Google still couldn’t confirm it; try again in a minute.` : `${name}: Google’s list is read again and the board matches it.`;
    case 'search_check':
      return c.search?.row?.sitemapAt ? `${name}: in Google Search Console, sitemap sent.` : c.search?.row ? `${name}: Search Console checked.` : '';
    default:
      return '';
  }
}
const ACTION_NAME: Record<string, string> = { mail_save: 'Save the mail domain', mail_move: 'Move their mail here', mail_hold: 'Hold our MX back', mail_check: 'Check the mail records', search_start: 'Get the Search Console record', search_check: 'Check Search Console', search_owner: 'Save their Google address', search_recheck: 'Check their Google address again', search_forget: 'Forget their Google address', search_release: 'Release Search Console anyway', domain_add: 'Add the domain', domain_check: 'Check now', domain_remove: 'Remove the domain', password: 'Make a password', preview: 'Back to preview', start: 'Start the free trial', customer: 'Make it live', pause: 'Pause the site', takedown: 'Take it down', track: 'Track this site', sent: 'Mark as sent' };
/** A client address still on Search Console through us while the site isn't open to search (paused, taken down): the fold opens to say so. */
const searchHeldClosed = (c: TrialCard) => !!c.search && !c.search.open && !!c.search.row && (!!c.search.row.clientGoogle || !!c.search.row.ownerUnsure);
/** The card's status badge. A preview whose message is marked sent says so, in step with its Next line and progress chips. */
const stageLabel = (c: TrialCard, sent: boolean) => (c.site.status === 'preview' && sent ? 'Preview sent' : c.stage.label);
/** "Reminder sent", "Setup-fee note sent": the card's message title, said as done. */
const sentName = (c: TrialCard) => c.messageTitle.replace(/ to send$/, ' sent');

/** Where a site is on its way from preview to paying customer, counted as done. */
function Steps({ c }: { c: TrialCard }) {
  const s = c.site;
  // `label` names the step as done; `todo` says it as the action to take, so "Next:" never reads like a finished state.
  // `to`: the fold or stage form on this card that does the step (JUMP_ID), when the card has it; the Next chip links there.
  const buttons = stageButtons(c);
  const steps = [
    // A preview ticks this once its message is marked sent (the same rule as the card's Next line), not only when the trial starts.
    { label: 'Preview sent', todo: 'send the preview', done: s.status !== 'preview' || messageSent(s, c.stage), to: c.message ? JUMP_ID.preview(c.key) : '' },
    { label: 'Free trial', todo: 'start the free trial', done: Boolean(s.trialStartedAt) || s.status === 'customer', to: buttons.includes('start') ? JUMP_ID.start(c.key) : '' },
    { label: 'Live', todo: 'make it live', done: s.status === 'customer', to: buttons.includes('customer') ? JUMP_ID.customer(c.key) : '' },
    { label: 'Setup fee paid', todo: 'get the setup fee paid', done: s.setupPaid, to: JUMP_ID.billing(c.key) },
    { label: 'Subscription', todo: 'set up the subscription', done: subscriptionDone(s), to: JUMP_ID.billing(c.key) },
  ];
  const done = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done)?.label;
  return (
    <div className={styles.steps} aria-label={`${done} of ${steps.length} steps done`}>
      <span className={styles.stepsCount}>{done === steps.length ? '✓ All 5 done' : `${done} of ${steps.length} done`}</span>
      <ol>
        {steps.map((x) => (
          // The Next chip goes somewhere: a link to the step's fold or button (BoardKeys opens the fold on the way). With
          // nothing on the card to press it is a flat label like the other chips, so it never looks like a button that does nothing.
          <li key={x.label} data-done={x.done || undefined} data-next={x.label === next || undefined} data-flat={(x.label === next && !x.to) || undefined}>
            {x.done ? `✓ ${x.label}` : x.label === next ? (x.to ? <a href={`#${x.to}`} data-jump="">{`Next: ${x.todo}`}</a> : `Next: ${x.todo}`) : x.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The stage buttons: moving forward on the left, pausing and taking down apart on the right. */
/** The stage buttons a card shows (StageActions draws them; the Next chip links to one of them when it is the step). */
const stageButtons = (c: TrialCard) => {
  const s = c.site.status;
  return (['preview', 'start', 'customer', 'pause', 'takedown'] as const).filter((action) => {
    // Back to a preview: from a trial, a pause or a take-down, or a live site that isn't billed through Stripe.
    if (action === 'preview' && (!c.stageFromBoard || s === 'preview' || (s === 'customer' && c.site.billing !== '') || !c.tracked)) return false;
    if (action === 'start' && (s === 'customer' || (s === 'trial' && c.stage.tone !== 'alert'))) return false;
    // A trial pauses; so does a customer whose payment failed (the daily check does it overnight once the 14 days end; this does it sooner).
    if (action === 'pause' && s !== 'trial' && !(s === 'customer' && c.site.billing === 'past_due')) return false;
    if (action === 'takedown' && s !== 'paused' && s !== 'trial') return false;
    if (action === 'customer' && s === 'customer') return false;
    return true;
  });
};
/** Where a card's Next chip jumps to: the id of the fold or stage form on the card that does that step. */
const JUMP_ID: Record<'preview' | 'start' | 'customer' | 'billing', (key: string) => string> = {
  preview: (k) => `message-${k}`,
  start: (k) => `start-${k}`,
  customer: (k) => `live-${k}`,
  billing: (k) => `billing-${k}`,
};

function StageActions({ c, only, fill, nextLine }: { c: TrialCard; only: 'forward' | 'stop'; /** This card's filled button is its Start the free trial (cardFill). */ fill?: boolean; /** The card's Next line, said right above that button. */ nextLine?: string }) {
  const s = c.site.status;
  const shown = stageButtons(c);
  if (shown.length === 0) return null;
  const label = { preview: 'Back to preview', start: s === 'preview' ? 'Start the free trial' : 'Restart the free trial', pause: 'Pause the site', takedown: 'Take it down', customer: c.site.billing === 'past_due' ? 'Switch back on, 14 more days' : 'Make it live' };
  const button = (action: (typeof shown)[number], cls: string) => {
  const submit = <button type="submit" className={cls} data-busy={BUSY[action]} disabled={action === 'customer' && c.launch !== undefined && !c.launch?.contact}>{label[action]}</button>;
  // Before going live and Make it live sit in one box (LaunchChecks adds the "N of M checked" count), apart from the trial's button.
  const liveBlock = (go: React.ReactNode) => {
    const launch = c.launch;
    if (launch && launch.contact) {
      const items = [{ name: 'contact_tested', label: launch.contact === 'form' ? 'I tested the public contact form and the client received the message.' : 'I verified the public contact email reaches the client.' }];
      if (needsHostedApproval(launch, c.domain?.status)) items.push({ name: 'hosted_approved', label: `The client approved launching at ${new URL(c.url).hostname} while their domain is being set up.` });
      return <LaunchChecks items={items} button={go} />;
    }
    return (
      <div className={styles.liveBlock}>
        <fieldset className={styles.launchCheck}>
          <legend className={ui.label}>Before going live</legend>
          {!launch ? (
            <p className={ui.help}>
              The launch checks could not be read. Check that the preview is reachable, then{' '}
              {/* A plain link on purpose: a different query makes a full reload of the board, which reads the checks again. */}
              <a href={`/admin?recheck=${encodeURIComponent(c.key)}#site-${c.key}`} data-part="recheck">Check again</a>.
            </p>
          ) : (
            <p className={ui.help}>Add a public contact form or email address on the site.</p>
          )}
        </fieldset>
        <div className={styles.liveRow}>{go}</div>
      </div>
    );
  };
  return (
    <form key={action} id={action === 'start' || action === 'customer' ? JUMP_ID[action](c.key) : undefined} method="post" action="/api/publish/owner/trial" className={action === 'customer' && c.launch !== undefined ? styles.liveForm : undefined}>
      <input type="hidden" name="site" value={c.key} />
      <input type="hidden" name="action" value={action} />
      {action === 'start' && fill && nextLine && <p className={styles.next} data-part="next-line">{nextLine}</p>}
      {action === 'customer' && c.launch !== undefined ? liveBlock(submit) : submit}
      {action === 'start' && fill && <p className={ui.help} data-part="start-consequence">{c.stageFromBoard ? 'Starts the two free months, and the site becomes findable within a minute or two.' : 'Starts the two free months on the board.'} Nothing is emailed.</p>}
    </form>
  );
  };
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
  return forward.length === 0 ? null : <div className={styles.forward}>{forward.map((a) => button(a, a === 'preview' ? `${ui.ghost} ${styles.quietAction}` : a === 'start' && fill ? ui.primary : `${ui.secondary} ${styles.control}`))}</div>;
}

/**
 * What a missing sign-in means for the owner, in plain words (lib/sign-in-status.ts signInLine keeps the technical
 * line, which stays behind a "Details" fold). `why` is the same reason for the board-level line's Details, after the names.
 */
const SIGN_IN_WORDS: { has: string; one: string; why: string }[] = [
  {
    has: 'publiSH has no PUBLISH_HANDOFF_SECRET',
    one: 'Open admin will ask you to sign in to this site: publiSH can’t sign you in to it yet.',
    why: 'publiSH can’t sign you in to them yet.',
  },
  {
    has: 'no publishLogin',
    one: 'Open admin goes to this site’s own sign-in page, so it will ask you to sign in.',
    why: 'Open admin goes to each site’s own sign-in page.',
  },
  {
    has: 'LeftHandDev isn’t working yet',
    one: 'Signing in through publiSH isn’t working on this site yet, so Open admin will ask you to sign in.',
    why: 'signing in through publiSH isn’t working on them yet.',
  },
];
const signInWords = (line: SignInLineValue) => (line.ok ? undefined : SIGN_IN_WORDS.find((w) => line.text.includes(w.has)));

/** "A", "A and B", "A, B and C": names joined the way a sentence lists them. */
function joinNames(names: React.ReactNode[]): React.ReactNode[] {
  return names.flatMap((n, i) => (i === 0 ? [n] : [i === names.length - 1 ? ' and ' : ', ', n]));
}

/**
 * The card's sign-in line (lib/sign-in-status.ts signInLine): what works, or what's missing. Technical names sit behind
 * Details. A missing sign-in is information, not a failure: a plain note (no red), like the board-level line.
 */
function SignInLine({ line }: { line?: SignInLineValue }) {
  if (!line) return null;
  const words = signInWords(line);
  if (!words) return <p className={styles.note} data-kind={line.ok ? 'ok' : 'alert'} data-part="sign-in">{line.text}</p>;
  return (
    <div className={styles.note} data-part="sign-in">
      {words.one}{' '}
      <details className={styles.howto}>
        <summary>Details</summary>
        <p className={ui.help}>{line.text}</p>
      </details>
    </div>
  );
}

/** A sign-in reason two or more cards share, and those cards. */
interface SharedSignIn {
  line: SignInLineValue;
  cards: TrialCard[];
}
const cardName = (c: TrialCard) => (c.tracked ? c.site.client || c.name : c.name);

/**
 * Every shared missing sign-in, said once under the stage tiles in ONE plain line that names the sites (each a link to its
 * card), with one Details fold that gives each reason and its technical line. Neutral, not red: nothing has failed.
 */
function BoardSignIn({ shared }: { shared: SharedSignIn[] }) {
  if (shared.length === 0) return null;
  const all = shared.flatMap((m) => m.cards);
  return (
    <div className={styles.note} data-part="sign-in" data-shared="">
      Open admin will ask you to sign in on {joinNames(all.map((c) => <a key={c.key} href={`#site-${c.key}`}>{cardName(c)}</a>))}.{' '}
      <details className={styles.howto}>
        <summary>Details</summary>
        {shared.map((m) => (
          <p key={m.line.text} className={ui.help}>
            {m.cards.map(cardName).join(', ')}: {signInWords(m.line)?.why} {m.line.text}
          </p>
        ))}
      </details>
    </div>
  );
}

/** "3 days ago", from the clock the board was drawn with. */
function ago(iso: string, now: Date): string {
  const days = Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
/** "4 minutes ago", "3 hours ago", "2 days ago": finer than `ago`, for when something was last checked. */
export function agoFine(iso: string, now: Date): string {
  const mins = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(mins)) return '';
  if (mins < 1) return 'just now';
  if (mins < 60) return mins === 1 ? 'a minute ago' : `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
  return ago(iso, now);
}

/**
 * When a paid-up subscription renews or ends, from what the webhook stored (migration 0134): "renews January 12"
 * (monthly), "renews yearly on January 12, 2027", "ends January 12" when it is set to cancel at the period's end (with
 * the year on a yearly plan). '' when no date is known: a site shows none until its next Stripe event.
 */
export function renewalPhrase(s: Pick<HostedSite, 'billing' | 'currentPeriodEnd' | 'billingInterval' | 'cancelAtPeriodEnd'>): string {
  if (s.billing !== 'active' || !s.currentPeriodEnd || !Number.isFinite(Date.parse(s.currentPeriodEnd))) return '';
  const end = s.currentPeriodEnd;
  if (s.cancelAtPeriodEnd) return `ends ${s.billingInterval === 'month' ? monthDay(end) : longDate(end)}`;
  if (s.billingInterval === 'month') return `renews ${monthDay(end)}`;
  if (s.billingInterval === 'year') return `renews yearly on ${longDate(end)}`;
  return `renews ${longDate(end)}`;
}

/**
 * The money side of a live, trial or paused card in one quiet line, only from what the ledger row already holds (no
 * Stripe call): the plan, where the subscription stands and since when, and for a paid-up subscription when it renews
 * or ends (renewalPhrase), in place of Stripe's last update. Null for a preview or a site taken down.
 */
export function accountLine(c: TrialCard): string | null {
  const s = c.site;
  if (s.status !== 'customer' && s.status !== 'trial' && s.status !== 'paused') return null;
  const plan = s.plan ? `${HOSTING_NAME[s.plan]} plan` : '';
  const renewal = renewalPhrase(s);
  const money =
    s.billing === 'active'
      ? `${plan || 'Plan not set'}, subscription paid up${renewal ? `, ${renewal}` : s.billingEventAt ? ` (Stripe’s last update ${longDate(s.billingEventAt)})` : ''}`
      : s.billing === 'past_due'
        ? `${plan || 'Plan not set'}, payment failed${s.pastDueSince ? ` on ${longDate(s.pastDueSince)}` : ''}`
        : s.billing === 'canceled'
          ? `${plan || 'Plan not set'}, subscription cancelled${s.billingEventAt ? ` ${longDate(s.billingEventAt)}` : ''}`
          : plan
            ? `${plan}${s.status === 'trial' ? ' chosen' : ''}, no subscription yet`
            : 'Plan not set up yet';
  return s.status === 'paused' && s.pausedAt ? `Paused since ${longDate(s.pausedAt)}. ${money}` : money;
}

/** When the card's facts were last looked at: the site's answer is from this page load; a domain says when Cloudflare was last asked. */
export function checkedLine(c: TrialCard, reach: Reach, now: Date): string {
  const site = reach === 'skipped' ? 'Site not checked: outside the test scope' : reach === 'unknown' ? 'Couldn’t reach the site just now' : `Site ${reach === 'up' ? 'answered' : 'didn’t answer'} just now`;
  const d = c.domain;
  const when = d?.checkedAt ? agoFine(d.checkedAt, now) : '';
  return d && when ? `${site}; ${d.hostname} checked ${when}` : site;
}
/** How many info rows a tracked card shows (Editor login, Password, Trial ends, Account, Checked, Their setup, Visits). */
export const infoRows = (c: TrialCard) =>
  (c.site.status !== 'customer' ? 1 + (c.password || c.site.status === 'preview' || c.site.status === 'trial' ? 1 : 0) : 0) +
  (c.endsOn ? 1 : 0) + (accountLine(c) !== null ? 2 : 0) + (c.setup !== undefined ? 1 : 0) + (c.visits !== undefined ? 1 : 0);
/** The rows go under one "Login and details" fold when there are two or more: a fold around one row would make the card longer. */
export const infoFolded = (c: TrialCard) => infoRows(c) >= 2;

/**
 * A one-phrase status for the closed "Login and details" fold on a phone, only from what the card already has:
 * the login ("Login ready" with a kept password) and how far their setup is; a live site (no login rows) says where the
 * money stands. "Login ready, 9 of 12 answered", "No password yet, setup not read", "Subscription paid up".
 */
export function infoStatus(c: TrialCard): string {
  const s = c.site;
  const parts: string[] = [];
  if (c.password) parts.push('Login ready');
  else if (s.status === 'preview' || s.status === 'trial') parts.push('No password yet');
  if (c.setup === null) parts.push('setup not read');
  else if (c.setup) parts.push(`${c.setup.answered} of ${c.setup.questions} answered`);
  if (!parts.length && accountLine(c) !== null) parts.push((BILLING_LABEL[s.billing] ?? s.billing).toLowerCase());
  const line = parts.join(', ') || 'Editor login';
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** A short plain status for the closed "Client and billing" fold, from the ledger row the card already has. */
const billingStatus = (c: TrialCard) =>
  [c.site.plan ? `${HOSTING_NAME[c.site.plan]} plan` : 'No plan', c.site.setupPaid ? 'setup fee paid' : 'setup fee unpaid', ...(c.site.billing ? [(BILLING_LABEL[c.site.billing] ?? c.site.billing).toLowerCase()] : [])].join(', ');

function SiteCard({ c: card, row, signIn, saved, did, stripe, made, lead: leadAction, error, typedAmount, now }: { c: TrialCard; row?: OwnerSiteRow; signIn?: SignInLineValue; saved?: string; did?: string; stripe: 'test' | 'live' | null; made?: MadeLink; /** This is the board's lead card, the most urgent one with a Next-step button: which one (fillOf). */ lead?: 'copy' | 'start' | null; error?: string | null; typedAmount?: string; /** The clock, for "Sent 3 days ago". */ now: Date }) {
  // The card's one filled button (cardFill), for its parts to read: none while a Stripe link just made here leads (Copy
  // link) or a press here failed (its note says what to press again).
  const fill = (made && made.site === card.key) || error ? null : cardFill(card, stripe);
  const c: TrialCard = { ...card, fill };
  const host = c.url.replace(/^https:\/\//, '');
  // The board's lead card: the most urgent one, whose message opens first (and alone stays open on a phone), unless a Stripe
  // link was just made (then Copy link leads).
  const lead = !made && !error ? leadAction : null;
  const justMade = Boolean(made && made.site === c.key);
  const savedHere = saved === c.key;
  const savedDetails = savedHere && (!did || did === 'save');
  const finished = savedHere && did && did !== 'save' ? finishLine(c, did) : '';
  const domainError = error && did?.startsWith('domain_') ? error : null;
  const mailError = error && did?.startsWith('mail_') ? error : null;
  const searchError = error && did?.startsWith('search_') ? error : null;
  const stageError = error && did === 'password' ? error : error && did && did !== 'save' && !domainError && !mailError && !searchError ? `${ACTION_NAME[did] ?? 'That change'} didn’t go through for ${c.site.client || c.name}: it couldn’t be saved just now. Nothing changed. Press it again below; if it keeps failing, try in a few minutes.` : '';
  const detailsError = error && did === 'save' ? 'Client details weren’t saved. Check the editor login email (like name@example.com) and try again.' : '';
  const billingError = error && !did ? error : null;
  // A card whose Next step is its message shows that message first, open, right under the progress chips.
  const urgent = nextIsMessage(c) && !justMade;
  const sent = messageSent(c.site, c.stage);
  // Once its message is marked sent, the stage's "Send the …" step is done: the rest of the line still stands.
  const next = sent ? (c.site.status === 'preview' ? 'You sent it. Next, start the free trial.' : c.stage.next.replace(/\s*Send the [^.]*\.\s*/g, ' ').trim()) : c.stage.next;
  // The setup fee is asked under its note as well as in Billing (one form, `setup-<key>`), while the note still has its blank.
  const invoiceHere = !c.site.setupPaid && Boolean(c.message?.includes('[invoice link]'));
  const planLine = [
    c.site.plan ? `${HOSTING_NAME[c.site.plan]}, ${planMonthlyLabel(c.site.plan)}` : 'No plan chosen yet',
    c.site.setupPaid ? 'setup fee paid' : 'setup fee not paid',
    (BILLING_LABEL[c.site.billing] ?? c.site.billing).toLowerCase(),
  ].join(' · ');
  // The money side and when things were last looked at: a live, trial or paused card (from data the board already has).
  const account = accountLine(c);
  // A stage change that names the message as its next step opens it.
  const finishOpens = savedHere && (did === 'start' || did === 'customer');
  // On a phone only the board's lead card (the most urgent one) and a just-finished stage change keep the
  // message open; BoardKeys closes the other urgent ones there, so a card is not a screen of message. Wider, nothing changes.
  const messagePanel = <MessagePanel c={c} stripe={stripe} lead={lead === 'copy'} sent={sent} now={now} invoiceHere={invoiceHere} typedAmount={typedAmount} open={lead === 'copy' || urgent || finishOpens} keepOnPhone={lead === 'copy' || finishOpens} />;
  // The card's info rows, one copy: in the "Login and details" fold when there are two or more, else as they are.
  const facts = (
    <div className={styles.info}>
    <dl className={styles.facts}>
      {c.site.status !== 'customer' && (
        <>
          <dt>Editor login</dt>
          <dd>{c.email}</dd>
          {(c.password || c.site.status === 'preview' || c.site.status === 'trial') && <dt>Password</dt>}
          {(c.password || c.site.status === 'preview' || c.site.status === 'trial') && <dd>
            {c.password ? (
              <SecretValue text={c.password} id={`pw-${c.key}`} who={c.site.client || c.name} wrapClass={styles.secret} buttonClass={`${ui.secondary} ${styles.small}`} />
            ) : (
              <span>None kept yet.</span>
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
      {account && (
        <>
          <dt>Account</dt>
          <dd data-part="account">{account}</dd>
          <dt>Checked</dt>
          <ReachDetail lines={{
            up: checkedLine(c, 'up', now),
            down: checkedLine(c, 'down', now),
            unknown: checkedLine(c, 'unknown', now),
            skipped: checkedLine(c, 'skipped', now),
          }} />
        </>
      )}
      {c.setup !== undefined && (
        <>
          <dt>Their setup</dt>
          <dd>{c.setup === null ? 'Setup progress is unavailable. Reload the board to check again.' : `${c.setup.stepsDone} of ${c.setup.steps} steps, ${c.setup.answered} of ${c.setup.questions} questions answered`}</dd>
        </>
      )}
      {c.visits !== undefined && (
        <>
          <dt>Visits</dt>
          <dd>{c.visits === null ? 'Couldn’t read just now' : `${c.visits} in the last 30 days`}</dd>
        </>
      )}
    </dl>
    {/* Make a (new) password: under the rows on the card's left edge, or in the message's "Still to fill in" note while
        that is the card's step (MessagePanel). One form, never both. */}
    {makesPassword(c) && c.fill !== 'password' && <PasswordForm c={c} />}
    </div>
  );
  if (!c.tracked) {
    return (
      <li id={`site-${c.key}`} className={styles.site}>
        <div className={styles.siteHead}>
          <div className={styles.siteId}>
            <span className={styles.siteName}>{c.name}</span>
            <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{host}</a>
          </div>
          <div className={styles.siteTools}>
            <ReachStatus site={c.key} className={styles.reachStatus} labelClass={styles.reach} buttonClass={`${ui.secondary} ${styles.small}`} />
            <OpenAdmin row={row} url={c.url} />
          </div>
        </div>
        <ReachHelp className={styles.reachHelp} />
        <SignInLine line={signIn} />
        <form method="post" action="/api/publish/owner/trial" className={styles.actions}>
          <input type="hidden" name="site" value={c.key} />
          <input type="hidden" name="action" value="track" />
          <button type="submit" className={ui.secondary}>Track this site</button>
        </form>
        {c.stageFromBoard && <p className={ui.help} data-part="track-follows">This site takes its stage from the board, so once tracked it shows as a preview (hidden from search) within a minute or two.</p>}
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
            {c.site.status === 'trial' || c.site.status === 'customer' ? `${STATUS_LABEL[c.site.status]} · ${c.stage.label}` : stageLabel(c, sent)}
          </span>
          <ReachStatus site={c.key} className={styles.reachStatus} labelClass={styles.reach} buttonClass={`${ui.secondary} ${styles.small}`} />
          <OpenAdmin row={row} url={c.url} />
        </div>
      </div>
      <ReachHelp className={styles.reachHelp} />
      {/* The finish line sits at the card's top, where the page lands after a press (the sticky header clears it). */}
      {finished && <p className={styles.note} data-kind="ok" role="status">✓ {finished}</p>}
      {savedDetails && <p className={styles.note} data-kind="ok" role="status">✓ Saved {possessive(c.site.client || c.name)} client details.</p>}
      {stageError && <p className={styles.note} data-kind="alert" role="alert">{stageError}</p>}
      <SignInLine line={signIn} />
      <Steps c={c} />
      {sent && c.site.messageSentAt && <p className={styles.sentLine}>✓ {sentName(c)} {longDate(c.site.messageSentAt)}.</p>}
      {/* The Next line sits right above the button that does it. When that is Start the free trial, it is said at that button instead. */}
      {next && fill !== 'start' && <p className={styles.next}>{next}</p>}
      {urgent && c.message && <div className={styles.panels}>{messagePanel}</div>}
      {/* Login and details: the card's info rows. One fold, closed on a phone so the card is short; on a wider screen its
          summary is hidden and the rows show as always (CSS, and BoardKeys keeps `open` in step with the width). It opens
          on its own finish: a password just made, or one that failed. */}
      {infoFolded(c) ? (
        <details className={`${styles.panel} ${styles.infoFold}`} data-fold="info" open={did === 'password' && (savedHere || Boolean(stageError))}>
          <summary>Login and details<span className={styles.foldStatus}>{infoStatus(c)}</span></summary>
          {facts}
        </details>
      ) : (
        facts
      )}
      <StageActions c={c} only="forward" fill={fill === 'start'} nextLine={next} />
      <div className={styles.panels}>
        {!urgent && messagePanel}
        <details id={JUMP_ID.billing(c.key)} className={styles.panel} open={Boolean(justMade || billingError || savedDetails || detailsError)}>
          <summary>Client and billing<span className={styles.foldStatus}>{billingStatus(c)}</span></summary>
          <p className={styles.summaryLine}>{planLine}</p>
          {/* Always Billing first (where a just-made link or a billing error shows), then the client's details. */}
          <h4 className={styles.subTitle}>Billing</h4>
          <Billing c={c} stripe={stripe} made={made} error={billingError} typedAmount={typedAmount} twin={invoiceHere && stripe !== null} />
          <h4 className={styles.subTitle}>Client details</h4>
          {detailsError && <p className={styles.note} data-kind="alert" role="alert">{detailsError}</p>}
          <ClientForm c={c} saved={savedDetails ? saved : undefined} />
        </details>
        {c.domain !== undefined && <DomainPanel c={c} error={domainError} mailError={mailError} searchError={searchError} open={Boolean(domainError || mailError || searchError || searchHeldClosed(c) || (savedHere && (did?.startsWith('domain_') || did?.startsWith('mail_') || did?.startsWith('search_'))))} />}
        <StageActions c={c} only="stop" />
      </div>
    </li>
  );
}

/** Pending, Verified, or In use: where a site's own domain stands. */
const domainState = (d: SiteDomain) => (d.withdrawnAt ? 'Disconnecting' : d.status !== 'verified' ? 'Pending' : d.inUseAt && d.shopRouteReady !== false ? 'In use' : 'Verified');
/** The same, said for the closed Own domain fold: "Waiting for DNS", "Not working" (it was in use), "Verified", "Live". */
const domainSummary = (d: SiteDomain) => (d.withdrawnAt ? 'Disconnecting' : d.status !== 'verified' ? (d.inUseAt ? 'Not working' : 'Waiting for DNS') : d.inUseAt && d.shopRouteReady !== false ? 'Live' : 'Verified');

/**
 * A site's own domain (lib/custom-domains.ts): the field to add one, then the records the client adds at their registrar
 * (the CNAME to our fallback origin and the TXT records Cloudflare returned, never made up), where it stands, Check now
 * and, apart, Remove. The board checks a pending domain every minute on its own (each time it loads).
 */
function DomainPanel({ c, error, mailError, searchError, open }: { c: TrialCard; error: string | null; mailError: string | null; searchError: string | null; open: boolean }) {
  const d = c.domain;
  const unavailableId = c.domainReady ? undefined : `domain-off-${c.key}`;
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
        {d ? <span className={styles.domainState} data-state={d.status !== 'verified' ? 'pending' : d.inUseAt && d.shopRouteReady !== false ? 'use' : 'verified'}>{domainSummary(d)}</span> : <span className={styles.foldStatus}>{c.domainReady ? 'No domain' : 'Setup unavailable'}</span>}
      </summary>
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      <h4 className={styles.subTitle}>Website address</h4>
      {!d ? (
        form(
          'add',
          <>
            {!c.domainReady && (
              <p className={styles.summaryLine} id={unavailableId}>
                publiSH’s Cloudflare connection has to be set up first. Refresh this board once it’s connected.
              </p>
            )}
            <DomainField label={`${possessive(name)} domain`} disabled={!c.domainReady} describedBy={unavailableId} className={ui.input} labelClass="sr-only" fieldClass={ui.field} hintClass={styles.fieldHint} />
            {c.domainReady && (
              <>
                <p className={ui.help}>Usually the www address.</p>
                <details className={styles.howto}>
                  <summary>Using a bare domain?</summary>
                  <p className={ui.help}>A bare domain (example.com) needs a DNS host that can point the bare name with CNAME flattening or an ALIAS record (Cloudflare, Namecheap, Porkbun and others can); otherwise use www.</p>
                </details>
              </>
            )}
            <div className={styles.saveRow}>
              <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy={BUSY.domain_add} disabled={!c.domainReady} aria-describedby={unavailableId}>Add the domain</button>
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
          ) : d.status === 'verified' && d.shopRouteReady === false ? (
            <p className={ui.help}>Verified by Cloudflare. The shop keeps its publiSH address until its new address works over HTTPS.</p>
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
      {/* The client's mailbox, under its own heading. It doesn't depend on the website domain: it stays when that is removed. */}
      <MailboxPanel siteKey={c.key} name={name} websiteHost={d?.hostname ?? null} mail={c.mail ?? null} error={mailError} />
      {c.search && <SearchPanel siteKey={c.key} name={name} view={c.search} error={searchError} />}
    </details>
  );
}

/** The Pricing page's setup fee for the card's plan, as a suggestion only: the owner still types the amount. */
const setupHint = (plan: HostedSite['plan']) =>
  plan ? `$${SETUP_FEE[plan]} for a ${HOSTING_NAME[plan]} plan, plus any add-on setup` : `$${SETUP_FEE.site} for a Site or $${SETUP_FEE.shop} for a Shop, plus any add-on setup`;

/** A card's message to send, with what is still to fill in and, for a card link, the button that makes it. */
function MessagePanel({ c, stripe, lead, open, keepOnPhone = false, sent, now, invoiceHere, typedAmount }: { c: TrialCard; stripe: 'test' | 'live' | null; lead: boolean; open: boolean; /** Stays open on a phone too (BoardKeys MESSAGE_FOLD). */ keepOnPhone?: boolean; sent: boolean; now: Date; invoiceHere: boolean; typedAmount?: string }) {
  if (!c.message) return null;
  // Placeholders the owner still has to fill in before sending, named in one line.
  const blanks = Array.from(new Set(c.message.match(/\[(password|amount|invoice link|card link)\]/g) ?? []));
  return (
          <details id={JUMP_ID.preview(c.key)} className={styles.panel} data-fold="message" data-keep={keepOnPhone || undefined} open={open}>
            <summary>{c.messageTitle}<span className={styles.foldStatus}>{sent && c.site.messageSentAt ? `Sent ${ago(c.site.messageSentAt, now)}` : 'Not sent'}</span></summary>
            <MessagePreview id={`msg-${c.key}`} title={c.messageTitle} text={c.message} />
            {/* What is still to fill in, with the button that fills it right there (Make a password), then any other fixer, then
                Copy message: in the order they are done. The card's one filled button is whichever is its step now (cardFill). */}
            {blanks.length > 0 && (
              <div className={styles.note} data-kind="warn" data-part="blanks">
                Still to fill in before you send: {blanks.join(', ')}.{blanks.includes('[amount]') ? ` [amount] is the setup fee you agreed: ${setupHint(c.site.plan)}.` : ''}{blanks.includes('[invoice link]') ? ' [invoice link] fills in by itself when you create the setup invoice.' : ''}{c.fill === 'password' ? ' The password fills in by itself when you make it.' : ''}
                {c.fill === 'password' && <PasswordForm c={c} filled />}
              </div>
            )}
            {invoiceHere && (
              // The blank filled where it is: the same setup-invoice form as Billing's (`setup-<key>`), joined by its id.
              <div className={styles.invoiceJob}>
                {stripe !== null && (
                  <label className={`${ui.field} ${styles.invoiceAmount}`}>
                    <span className={ui.label}>Setup fee</span>
                    <AmountField form={`setup-${c.key}`} required={false} initial={typedAmount ?? ''} invalid={typedAmount !== undefined} className={ui.input} hintClass={styles.fieldHint} moneyClass={ui.money} />
                  </label>
                )}
                <button type="submit" form={`setup-${c.key}`} className={c.fill === 'invoice' ? ui.primary : `${ui.secondary} ${styles.control}`} disabled={stripe === null} title={stripe === null ? STRIPE_OFF_TITLE : undefined} data-busy="Asking Stripe…">Create setup invoice</button>
                <div className={ui.help}>{stripe === null ? <>Needs Stripe connected first. <ConnectStripe /></> : `It goes into [invoice link] above by itself.${c.site.stripeCustomerId ? '' : ' Stripe also needs their email for receipts, under Client and billing.'}`}</div>
              </div>
            )}
            {blanks.includes('[card link]') && (
              <form method="post" action="/api/publish/owner/billing" className={styles.inline}>
                <input type="hidden" name="site" value={c.key} />
                <input type="hidden" name="action" value="card_link" />
                <button type="submit" className={c.fill === 'card' ? ui.primary : `${ui.secondary} ${styles.control}`} disabled={stripe === null || !c.site.stripeCustomerId} title={stripe === null ? STRIPE_OFF_TITLE : undefined}>Make the card link</button>
                <div className={ui.help}>{stripe === null ? <>Needs Stripe connected first. <ConnectStripe /></> : 'It goes into [card link] above by itself.'}</div>
              </form>
            )}
            <div className={styles.messageActions}>
              {/* Filled only when copying is the card's step; otherwise the same outlined button as Mark as sent beside it. A
                  blank still in the message makes it ask once before it copies. */}
              <CopyButton text={c.message} targetId={`msg-${c.key}`} className={c.fill === 'copy' ? ui.primary : `${ui.secondary} ${styles.control}`} blanks={blanks} confirmClass={`${ui.secondary} ${styles.control}`} remember>Copy message</CopyButton>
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
            {(lead || c.fill === 'copy') && <p className={ui.help} data-part="copy-consequence">Copying only puts the text on your clipboard: nothing is sent and nothing changes on the site.</p>}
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
                <option value="site">{`Site, ${planMonthlyLabel('site')}`}</option>
                <option value="shop">{`Shop, ${planMonthlyLabel('shop')}`}</option>
              </select>
            </label>
            <label className={styles.check}><input type="checkbox" name="setup_paid" defaultChecked={c.site.setupPaid} /> Setup fee paid</label>
            <label className={ui.field}><span className={ui.label}>Notes</span><textarea className={ui.textarea} name="notes" rows={3} defaultValue={c.site.notes} maxLength={2000} /></label>
            <div className={styles.saveRow}>
              <button type="submit" className={`${ui.secondary} ${styles.control}`} data-busy="Saving…">Save</button>
              {/* Said once to a screen reader, by the line at the card's top; this one is for the eye, beside Save. */}
              {saved === c.key && <span className={styles.note} data-kind="ok">Saved {possessive(c.site.client || c.name)} client details.</span>}
            </div>
          </form>
  );
}

export function OwnerSites({ owner, rows, reach, signIn = [], error, errorSite, typedAmount, did, cards = [], saved, stripe = null, made, extra, now = new Date() }: { owner: OwnerSession; rows: OwnerSiteRow[]; reach: Reach[]; /** Each row's sign-in line (lib/sign-in-status.ts), by index. */ signIn?: (SignInLineValue | null)[]; error: string | null; /** What was pressed (the route says), for the finish line or the error on that card. */ did?: string; /** The site a billing error belongs to: it shows in that card's Billing. */ errorSite?: string; /** A setup fee the route refused, put back in its field. */ typedAmount?: string; cards?: TrialCard[]; saved?: string; stripe?: 'test' | 'live' | null; made?: MadeLink ; /** The invite-only intake board (components/owner/JoinBoard.tsx), shown under the stage groups. */ extra?: React.ReactNode; /** The clock for "Sent 3 days ago" (tests set it). */ now?: Date }) {
  // Each card's own address row (live address first), for its reachability and its Open admin.
  const rowFor = (c: TrialCard) => {
    const i = rows.findIndex((r) => r.url.replace(/\/$/, '') === c.url);
    const j = i >= 0 ? i : rows.findIndex((r) => r.key === c.key);
    return { row: rows[j], reach: (reach[j] ?? 'unknown') as Reach, signIn: signIn[j] ?? undefined };
  };
  const onCards = new Set(cards.map((c) => rowFor(c).row?.url));
  const others = rows.map((r, i) => ({ r, reach: (reach[i] ?? 'unknown') as Reach })).filter((x) => !onCards.has(x.r.url));
  // Urgent first: alert, then warning, then a site that only needs a look (a preview not sent), then the rest.
  const rank = (c: TrialCard) => (!needsLook(c) ? 3 : c.stage.tone === 'alert' ? 0 : c.stage.tone === 'warn' ? 1 : 2);
  const groups = GROUPS.map((g) => ({ ...g, cards: cards.filter((c) => groupOf(c) === g.status).sort((a, b) => rank(a) - rank(b)) }));
  const attention = cards.filter(needsLook).sort((a, b) => rank(a) - rank(b));
  // The board's lead card: the most urgent one that has a button for its Next step (each card fills its own, cardFill).
  const leadCard = attention.find((c) => fillOf(c));
  const anyBoard = cards.some((c) => c.stageFromBoard);
  // A missing sign-in that two or more cards share is said once, under the stage tiles, not on every card.
  // In board order (stage groups, urgent first), so the names read the way the cards come.
  const missing = new Map<string, SharedSignIn>();
  for (const c of groups.flatMap((g) => g.cards)) {
    const l = rowFor(c).signIn;
    if (l && signInWords(l)) missing.set(l.text, { line: l, cards: [...(missing.get(l.text)?.cards ?? []), c] });
  }
  const sharedMissing = Array.from(missing.values()).filter((m) => m.cards.length >= 2);
  const isShared = (l?: SignInLineValue) => Boolean(l && sharedMissing.some((m) => m.line.text === l.text));
  return (
    <Frame owner={owner}>
      <BoardKeys />
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Hosted sites</h1>
        <div>
          <p className={ui.sub}>Signed in as {owner.name || owner.email}.</p>
          <nav aria-label="Other owner pages" className={styles.boardLinks}>
            <Link href="/admin/marketing">Marketing →</Link>
            <Link href="/admin/notes">Notes →</Link>
            <Link href="/admin/policies">Policies →</Link>
            <Link href="/admin/makers">Makers →</Link>
          </nav>
        </div>
      </div>
      {error && !cards.some((c) => c.key === errorSite) && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {error && cards.some((c) => c.key === errorSite) && (
        <p className={styles.note} data-kind="alert" role="status">
          {did ? <>{ACTION_NAME[did] ?? 'That change'} didn’t go through for </> : <>Billing for </>}<a href={`#site-${errorSite}`}>{cards.find((c) => c.key === errorSite)?.site.client || cards.find((c) => c.key === errorSite)?.name}</a>{did?.startsWith('domain_') || did?.startsWith('mail_') ? <>: nothing changed. <a href={`#site-${errorSite}`}>See why under its Own domain</a>.</> : did ? <>: it couldn’t be saved just now, and nothing changed. <a href={`#site-${errorSite}`}>Try it again on its card</a>.</> : <> didn’t go through. {error} <a href={`#site-${errorSite}`}>Open its Billing</a>.</>}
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
                {/* The last word and the arrow never part (a phone's narrow tile wrapped the arrow alone). */}
                <span className={styles.tileLabel}>{g.tile.split(' ').slice(0, -1).join(' ')}{g.tile.includes(' ') ? ' ' : ''}<span className={styles.noBreak}>{g.tile.split(' ').slice(-1)[0]}&nbsp;<span aria-hidden="true">→</span></span></span>
              </a>
            ))}
          </nav>
          {/* Always answered: which sites need the owner, why, and a link to each card. */}
          {attention.length > 0 ? (
            <p className={styles.note} data-kind="warn" role="status" data-part="needs-look">
              {attention.length === 1 ? '1 site needs a look: ' : `${attention.length} sites need a look: `}
              {attention.map((c, i) => (
                <span key={c.key}>
                  {i > 0 && ', '}
                  <a href={`#site-${c.key}`}>{c.site.client || c.name}</a> ({attentionOf(c).join(' and ')})
                </span>
              ))}
              .
            </p>
          ) : (
            <p className={styles.note} data-kind="ok" role="status" data-part="needs-look">Nothing needs you.</p>
          )}
          <BoardSignIn shared={sharedMissing} />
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
              {g.status === 'untracked' && (
                <p className={ui.help} data-part="track-help">
                  Tracking adds it to the board as a preview.{' '}
                  {g.cards.some((c) => c.stageFromBoard) ? 'A site that takes its stage from the board then shows as a preview within a minute or two (said on its card).' : 'Nothing changes on the site.'}
                </p>
              )}
              <ul className={styles.list}>
                {g.cards.map((c) => {
                  const { row, reach: r, signIn: line } = rowFor(c);
                  return (
                    <ReachCard key={c.key} initial={{ reach: r, checkedAt: now.toISOString() }}>
                      <SiteCard c={c} row={row} signIn={isShared(line) ? undefined : line} saved={saved} stripe={stripe} made={made} lead={c.key === leadCard?.key ? fillOf(c) : null} now={now} error={c.key === errorSite ? error : null} did={c.key === errorSite || c.key === saved ? did : undefined} typedAmount={c.key === errorSite ? typedAmount : undefined} />
                    </ReachCard>
                  );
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
