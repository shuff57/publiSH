import { siteStatement } from './site-key-db';
// The owner's ledger of hosted sites (migration 0063, shown on publiSH's /admin): who each site is for,
// whether their free two months are running, and whether they pay. Pure rules first (dates, wording),
// then the few D1 reads and writes. Showcase Worker only; no passwords or tokens are kept here.
import { clearPreviewLogin } from './preview-login';
import { LAPSE_GRACE_DAYS, lapseOf } from '@/lib/billing';
import { previewEmail } from '@/lib/preview';
import { cleanEmail } from '@/lib/owner-input';
import { daysLeft } from './hosted-stage';
import { resolveSiteKey } from './sites';

export const STATUSES = ['preview', 'trial', 'paused', 'customer', 'taken_down'] as const;
export type Status = (typeof STATUSES)[number];
export const PLANS = ['', 'site', 'shop'] as const;
export type Plan = (typeof PLANS)[number];

/** The free trial, in calendar months. */
export const TRIAL_MONTHS = 2;
/** Days left at which the owner is told to send a reminder (about day 45 and day 55 of 60). */
export const REMIND_AT = [15, 5] as const;

export interface HostedSite {
  key: string;
  client: string;
  editorEmail: string;
  status: Status;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  plan: Plan;
  setupPaid: boolean;
  notes: string;
  /** Billing (migration 0065, rules in lib/billing.ts). All empty until a Stripe subscription exists. */
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  billing: Billing;
  pastDueSince: string | null;
  pausedAt: string | null;
  /** When (Stripe's clock) the last billing event applied to this site happened: older ones that arrive late are ignored. Migration 0066. */
  billingEventAt: string | null;
  /** When the hosting plan's current period ends, its interval, and whether it is set to end then instead of renewing (migration 0134; filled by lib/billing-events.ts). Null/false until the next Stripe event says. */
  currentPeriodEnd: string | null;
  billingInterval: 'month' | 'year' | null;
  cancelAtPeriodEnd: boolean;
  /** "Mark as sent" (migration 0073): when the owner last said they sent the card's message, and which one (`Stage.sentKey`). */
  messageSentAt: string | null;
  messageSentKind: string;
}

export const BILLING_STATES = ['', 'active', 'past_due', 'canceled'] as const;
export type Billing = (typeof BILLING_STATES)[number];

/** `n` calendar months on, UTC, clamped to the month's last day (31 Dec + 2 months = 28 Feb). */
export function addMonths(from: Date, n: number): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + n, 1, from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(from.getUTCDate(), last));
  return d;
}

export { daysLeft } from './hosted-stage';

export const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** longDate without the year: "January 12". */
export const monthDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

export type Tone = 'quiet' | 'ok' | 'warn' | 'alert';
export interface Stage {
  label: string;
  /** What to do next, if anything. */
  next: string;
  tone: Tone;
  /** Which message the "Copy message" button builds. */
  message: MessageKind | null;
  /**
   * Which message this is, closely enough that marking it sent is about this one only: the 15-day reminder is not
   * the last one, and a second failed payment or a restarted trial is a new message. Set whenever `message` is.
   */
  sentKey?: string;
}

export type MessageKind = 'invite' | 'reminder' | 'ended' | 'setup' | 'payment';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * A paying customer's site asks whether it should still show only when its own settings have
 * BILLING = "live" (lib/site-pause.ts, design 6a step 4) and it has been redeployed. No site has that yet,
 * so for now pausing or taking one down is recorded here and nothing else. Say so on the board; delete this
 * once every customer site has it.
 */
const CUSTOMER_SITE_NOTE = ' This only records it unless that site has BILLING = "live" in its settings and has been redeployed: otherwise its public pages keep showing.';

export function stageOf(s: HostedSite, now: Date): Stage {
  const stage = stageOnly(s, now);
  return stage.message ? { ...stage, sentKey: sentKeyOf(s, stage, now) } : stage;
}

/** The message's own key (see `Stage.sentKey`): its kind, its step, and the dates that make it a new one. */
function sentKeyOf(s: HostedSite, stage: Stage, now: Date): string {
  switch (stage.message) {
    case 'payment':
      return `payment:${lapseOf(s, now).stage}:${s.pastDueSince ?? ''}`;
    case 'reminder':
      return `reminder:${s.trialEndsAt && daysLeft(s.trialEndsAt, now) <= REMIND_AT[1] ? 'last' : 'first'}:${s.trialEndsAt ?? ''}`;
    case 'ended':
    case 'invite':
      return `${stage.message}:${s.trialEndsAt ?? ''}`;
    default:
      return String(stage.message);
  }
}

/** The owner marked this stage's message as sent (and nothing has changed since): the site doesn't need a look for it. */
export const messageSent = (s: HostedSite, stage: Stage): boolean => Boolean(stage.sentKey && s.messageSentAt && s.messageSentKind === stage.sentKey);

function stageOnly(s: HostedSite, now: Date): Stage {
  // A paying customer whose payment failed, or whose site billing paused: the lapse clock (lib/billing.ts) comes first.
  const lapse = lapseOf(s, now);
  if (lapse.stage === 'grace') {
    return { label: `Payment failed ${plural(lapse.daysPastDue, 'day')} ago`, next: `Send the payment reminder. If it stays unpaid the site is paused in ${plural(lapse.graceLeft, 'day')}.`, tone: 'warn', message: 'payment' };
  }
  if (lapse.stage === 'pause_due') {
    return { label: `Payment overdue by ${plural(lapse.daysPastDue - LAPSE_GRACE_DAYS, 'day')}`, next: `The grace has run out: the daily check pauses the site overnight (or press Pause to do it now). Send the payment reminder.${CUSTOMER_SITE_NOTE}`, tone: 'alert', message: 'payment' };
  }
  if (lapse.holdLeft !== null) {
    return {
      label: 'Paused for non-payment, nothing deleted',
      next: `${lapse.stage === 'takedown_due' ? 'The hold has run out: the daily check takes the site down overnight (or press Take it down). It can come back once they pay.' : `Held for ${plural(lapse.holdLeft, 'more day')}, then taken down. It comes back as soon as they pay.`}${CUSTOMER_SITE_NOTE}`,
      tone: 'alert',
      message: null,
    };
  }
  // A cancelled subscription is its own state (decided 2026-12-13): the site is paused and nothing is deleted,
  // but it is not an unpaid bill. No non-payment wording, no hold, and nothing for the daily check to do.
  if (s.billing === 'canceled' && s.status === 'paused') {
    return {
      label: 'Cancelled, nothing deleted',
      next: `They ended their subscription, so the site is paused. Nothing is deleted. It comes back when they subscribe again, or press Make it live if they pay another way.${CUSTOMER_SITE_NOTE}`,
      tone: 'quiet',
      message: null,
    };
  }
  switch (s.status) {
    case 'preview':
      return { label: 'Preview, not sent', next: 'When you send it, start the free trial.', tone: 'quiet', message: 'invite' };
    case 'trial': {
      if (!s.trialEndsAt) return { label: 'Trial running', next: '', tone: 'ok', message: 'invite' };
      const left = daysLeft(s.trialEndsAt, now);
      if (left < 0) return { label: `Ended ${-left} day${left === -1 ? '' : 's'} ago`, next: 'The site now shows “this preview has ended”. Send the “ended” note.', tone: 'alert', message: 'ended' };
      if (left <= REMIND_AT[1]) return { label: `${left} day${left === 1 ? '' : 's'} left`, next: 'Send the last reminder.', tone: 'warn', message: 'reminder' };
      if (left <= REMIND_AT[0]) return { label: `${left} days left`, next: 'Send the reminder.', tone: 'warn', message: 'reminder' };
      return { label: `${left} days left`, next: '', tone: 'ok', message: 'invite' };
    }
    case 'paused':
      return { label: 'Paused, nothing deleted', next: 'If they come back: make it live when they’re paying, or restart the free trial to give them more time.', tone: 'quiet', message: null };
    case 'customer':
      return {
        label: s.plan ? `${s.plan === 'shop' ? 'Shop' : 'Site'} plan` : 'no plan chosen',
        next: s.setupPaid ? '' : 'Setup fee not marked paid yet.',
        tone: s.setupPaid ? 'ok' : 'warn',
        message: s.setupPaid ? null : 'setup',
      };
    case 'taken_down':
      return { label: 'Taken down, nothing deleted', next: 'It can come back: restart the free trial for more time, or make it live once they’re paying.', tone: 'quiet', message: null };
  }
}

export interface MessageInput {
  siteName: string;
  /** The site's public address and its editor address (https://…/admin). */
  url: string;
  editorUrl: string;
  email: string;
  endsAt: string | null;
  /** Only the setup note reads it: a shop plan also covers hooking up the shop. */
  plan?: Plan;
  /** The card's status. A preview's invite is worded for a site that is not live yet: its two months have not started. */
  status?: Status;
  /** The first failed payment, for the payment reminder's date. */
  pastDueSince?: string | null;
  /** The hosting terms page, only when it is public (lib/hosting-terms.ts termsPublic): the setup note then links it. */
  termsUrl?: string;
  /** A Stripe link just made for this site (the board shows it once): put in place of its slot in the note it belongs to. */
  links?: { invoice?: string; card?: string };
}

/** Where the setup invoice's payment page goes (made by the board's "Create setup invoice"). */
export const INVOICE_LINK_PLACEHOLDER = '[invoice link]';
/** Where the "update your card" page goes (made by the board's "Card-update link"). */
export const CARD_LINK_PLACEHOLDER = '[card link]';

/** Where the setup fee goes: the amount is the owner's to fill in, nothing is invented here. */
export const AMOUNT_PLACEHOLDER = '[amount]';

/** Where the password goes: it is made fresh by scripts/preview-owner.ts and never stored here. */
export const PASSWORD_PLACEHOLDER = '[password]';

const loginBlock = (m: MessageInput) => `Your site: ${m.url}\nTo make changes: ${m.editorUrl}\nEmail: ${m.email}\nPassword: ${PASSWORD_PLACEHOLDER}`;

export function messageFor(kind: MessageKind, m: MessageInput): string {
  const until = m.endsAt ? longDate(m.endsAt) : null;
  if (kind === 'payment') {
    const payBy = m.pastDueSince ? longDate(new Date(new Date(m.pastDueSince).getTime() + LAPSE_GRACE_DAYS * 86_400_000).toISOString()) : null;
    return [
      `Hi! A quick note about ${m.siteName}: the last hosting payment didn’t go through.`,
      '',
      `You can update your card here: ${m.links?.card ?? CARD_LINK_PLACEHOLDER}`,
      '',
      `If it isn’t sorted${payBy ? ` by ${payBy}` : ' soon'} I’ll have to pause the site. Nothing is deleted, and it comes straight back once the payment goes through.`,
    ].join('\n');
  }
  if (kind === 'setup') {
    const covers = ['moving your site to its own domain', 'setting up your email', ...(m.plan === 'shop' ? ['connecting your shop and payments'] : [])];
    return [
      `Hi! Thanks for choosing to keep ${m.siteName}. To make it fully yours there’s a one-time setup fee of ${AMOUNT_PLACEHOLDER}.`,
      '',
      `It covers ${covers.slice(0, -1).join(', ')}${covers.length > 1 ? ' and ' : ''}${covers[covers.length - 1]}, plus any changes you’d like to the design. After that, hosting is billed as agreed. Nothing changes on your site until you’ve paid.`,
      '',
      `Your invoice, with how to pay, is here: ${m.links?.invoice ?? INVOICE_LINK_PLACEHOLDER}`,
      ...(m.termsUrl ? ['', `The hosting terms you’re agreeing to are here: ${m.termsUrl}`] : []),
      '',
      'Once it’s settled I’ll start the setup and let you know when it’s live.',
    ].join('\n');
  }
  if (kind === 'reminder') {
    return [
      `Hi! A quick note about ${m.siteName}: your free two months end${until ? ` on ${until}` : ' soon'}.`,
      '',
      'If you’d like to keep it, tell me and we’ll make any changes you want, then set up your domain and email so it stays live. If not, no pressure: I’ll just take it down.',
      '',
      loginBlock(m),
    ].join('\n');
  }
  if (kind === 'ended') {
    return [
      `Hi! The free two months on ${m.siteName} are up${until ? ` (${until})` : ''}, so I’m pausing the site. Nothing is deleted.`,
      '',
      'If you’d like to keep going, just say so and I’ll switch it back on and we’ll finish it together.',
    ].join('\n');
  }
  if (m.status === 'preview') {
    // Still a preview: the trial has not started, so this says only what is true now (and is just as true after the trial starts).
    return [
      `Hi! Your ${m.siteName} site is ready to look at. It’s free to try for two months, and the two months start when I switch your trial on. I’ll tell you the date.`,
      '',
      'You can change the words and photos yourself with the login below. The trial is limited on purpose: it’s there to see whether you like it and whether people find it. If you do, we’ll make it fully yours and set up your domain and email.',
      '',
      loginBlock(m),
    ].join('\n');
  }
  return [
    `Hi! Your ${m.siteName} site is ready to look at. It’s live and free for two months${until ? `, until ${until}` : ''}.`,
    '',
    'You can change the words and photos yourself with the login below. The trial is limited on purpose: it’s there to see whether you like it and whether people find it. If you do, we’ll make it fully yours and set up your domain and email.',
    '',
    loginBlock(m),
  ].join('\n');
}

// --- D1 -------------------------------------------------------------------------------------------

export type Db = { prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; all: <T>() => Promise<{ results: T[] }>; run: () => Promise<unknown> } } };

interface Row {
  site_key: string;
  client: string;
  editor_email: string;
  status: Status;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  plan: Plan;
  setup_paid: number;
  notes: string;
  // Added by migration 0065: undefined until it is applied, which reads as "no billing yet".
  stripe_customer_id?: string;
  stripe_subscription_id?: string;
  billing?: Billing;
  past_due_since?: string | null;
  paused_at?: string | null;
  billing_event_at?: string | null;
  // Added by migration 0134: undefined until it is applied, which reads as "no renewal date known".
  current_period_end?: string | null;
  billing_interval?: string | null;
  cancel_at_period_end?: number | null;
  // Added by migration 0073: undefined until it is applied, which reads as "not marked sent".
  message_sent_at?: string | null;
  message_sent_kind?: string | null;
}

const fromRow = (r: Row): HostedSite => ({
  key: resolveSiteKey(r.site_key),
  client: r.client,
  editorEmail: r.editor_email,
  status: r.status,
  trialStartedAt: r.trial_started_at,
  trialEndsAt: r.trial_ends_at,
  plan: r.plan,
  setupPaid: r.setup_paid === 1,
  notes: r.notes,
  stripeCustomerId: r.stripe_customer_id ?? '',
  stripeSubscriptionId: r.stripe_subscription_id ?? '',
  billing: r.billing ?? '',
  pastDueSince: r.past_due_since ?? null,
  pausedAt: r.paused_at ?? null,
  billingEventAt: r.billing_event_at ?? null,
  currentPeriodEnd: r.current_period_end ?? null,
  billingInterval: r.billing_interval === 'month' || r.billing_interval === 'year' ? r.billing_interval : null,
  cancelAtPeriodEnd: r.cancel_at_period_end === 1,
  messageSentAt: r.message_sent_at ?? null,
  messageSentKind: r.message_sent_kind ?? '',
});

/** Every ledger row by site key. A table that is not there yet (migration not applied) reads as empty. */
export async function readLedger(db: Db): Promise<Map<string, HostedSite>> {
  try {
    return await readLedgerStrict(db);
  } catch {
    return new Map();
  }
}

/**
 * The same read, but a failure throws. For code that WRITES from what it reads (the billing webhook): an
 * unreadable ledger must not look like an empty one, or an event would be dealt with as "nothing to do".
 */
export async function readLedgerStrict(db: Db): Promise<Map<string, HostedSite>> {
  const { results } = await db.prepare('SELECT * FROM hosted_sites').bind().all<Row>();
  const out = new Map<string, HostedSite>();
  for (const row of results) {
    const site = fromRow(row);
    if (out.has(site.key)) throw new Error('Conflicting hosted_sites keys: 3d4u and 4u3d');
    out.set(site.key, site);
  }
  return out;
}

/** A site with no row yet. */
export const blankSite = (key: string): HostedSite => ({
  key,
  client: '',
  editorEmail: '',
  status: 'preview',
  trialStartedAt: null,
  trialEndsAt: null,
  plan: '',
  setupPaid: false,
  notes: '',
  stripeCustomerId: '',
  stripeSubscriptionId: '',
  billing: '',
  pastDueSince: null,
  pausedAt: null,
  billingEventAt: null,
  currentPeriodEnd: null,
  billingInterval: null,
  cancelAtPeriodEnd: false,
  messageSentAt: null,
  messageSentKind: '',
});

export const editorEmailOf = (s: HostedSite) => s.editorEmail || previewEmail(s.key);

export type TrialAction = 'track' | 'preview' | 'start' | 'pause' | 'takedown' | 'customer' | 'save' | 'sent';

export interface SaveFields {
  client: string;
  editorEmail: string;
  plan: Plan;
  setupPaid: boolean;
  notes: string;
}

/** Reads the details form: anything off the lists is refused (null), so a bad post changes nothing. */
export function readFields(form: FormData): SaveFields | null {
  const text = (k: string, max: number) => String(form.get(k) ?? '').trim().slice(0, max);
  const plan = String(form.get('plan') ?? '') as Plan;
  const typedEmail = text('editor_email', 254);
  const editorEmail = (cleanEmail(typedEmail) ?? typedEmail).toLowerCase();
  if (!PLANS.includes(plan)) return null;
  if (editorEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editorEmail)) return null;
  return { client: text('client', 120), editorEmail, plan, setupPaid: form.get('setup_paid') === 'on', notes: text('notes', 2000) };
}

/** Applies one owner action. `start` (re)starts the two months from `now`; the others change the status only. */
export async function applyAction(db: Db, key: string, action: TrialAction, fields: SaveFields | null, now: Date = new Date()): Promise<void> {
  if (action === 'sent') return markSent(db, key, now);
  await siteStatement(db, 'INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?site)', key).run();
  const stamp = now.toISOString();
  if (action === 'track') return;
  if (action === 'preview') {
    // Back to a preview: hidden from search again, the two months' dates kept for the record.
    await siteStatement(db, "UPDATE hosted_sites SET status = 'preview', updated_at = ? WHERE site_key = ?site", stamp, key).run();
    return;
  }
  if (action === 'start') {
    await siteStatement(db, "UPDATE hosted_sites SET status = 'trial', trial_started_at = ?, trial_ends_at = ?, updated_at = ? WHERE site_key = ?site", stamp, addMonths(now, TRIAL_MONTHS).toISOString(), stamp, key)
      .run();
  } else if (action === 'pause' || action === 'takedown' || action === 'customer') {
    const status: Status = action === 'pause' ? 'paused' : action === 'takedown' ? 'taken_down' : 'customer';
    // A customer signs in with their own login, and a site taken down has no one to send a password to:
    // the preview password the board could show again is forgotten (lib/preview-login.ts).
    if (action !== 'pause') await clearPreviewLogin(db, key);
    if (action === 'pause') {
      // Pausing a customer whose payment failed is how the 14 days end: note when, so the hold before a
      // take-down is counted and a payment that arrives later brings the site back (lib/billing.ts). Read
      // first, and only then name the newer column, so this still works before migration 0065.
      const cur = await siteStatement(db, 'SELECT * FROM hosted_sites WHERE site_key = ?site', key).first<Row>();
      if (cur?.status === 'customer' && cur.billing === 'past_due') {
        await siteStatement(db, "UPDATE hosted_sites SET status = 'paused', paused_at = ?, updated_at = ? WHERE site_key = ?site", stamp, stamp, key).run();
        return;
      }
    }
    if (action === 'customer') {
      // Switching a lapsed customer back on by hand gives them a fresh grace. Left alone, their old failed-payment
      // date would still be more than 14 days back, and the daily check (lib/billing-lapse.ts) would pause the
      // site again overnight, with no word to anyone. Same read-first care as the pause above.
      const cur = await siteStatement(db, 'SELECT * FROM hosted_sites WHERE site_key = ?site', key).first<Row>();
      if (cur?.billing === 'past_due') {
        await siteStatement(db, "UPDATE hosted_sites SET status = 'customer', past_due_since = ?, paused_at = NULL, updated_at = ? WHERE site_key = ?site", stamp, stamp, key).run();
        return;
      }
      // A cancelled site made live by hand: billing stays 'canceled' (there is no subscription to bill), but the date its
      // pause began has to go, or the row says it is both a customer and paused since a cancellation.
      if (cur?.billing === 'canceled') {
        await siteStatement(db, "UPDATE hosted_sites SET status = 'customer', paused_at = NULL, updated_at = ? WHERE site_key = ?site", stamp, key).run();
        return;
      }
    }
    await siteStatement(db, 'UPDATE hosted_sites SET status = ?, updated_at = ? WHERE site_key = ?site', status, stamp, key).run();
  } else if (action === 'save' && fields) {
    await siteStatement(db, 'UPDATE hosted_sites SET client = ?, editor_email = ?, plan = ?, setup_paid = ?, notes = ?, updated_at = ? WHERE site_key = ?site', fields.client, fields.editorEmail, fields.plan, fields.setupPaid ? 1 : 0, fields.notes, stamp, key)
      .run();
  }
}

/**
 * "Mark as sent": notes that the owner sent the card's current message. Which one is worked out here, from the row
 * as it stands (never from the form), so a stale page can't mark a different message. Only this action names the
 * 0073 columns, so every other button keeps working before that migration is applied. A site with no row, or
 * with nothing to send, is refused (it throws) and nothing changes.
 */
async function markSent(db: Db, key: string, now: Date): Promise<void> {
  const cur = await siteStatement(db, 'SELECT * FROM hosted_sites WHERE site_key = ?site', key).first<Row>();
  if (!cur) throw new Error('not tracked');
  const sentKey = stageOf(fromRow(cur), now).sentKey;
  if (!sentKey) throw new Error('nothing to send');
  const stamp = now.toISOString();
  await siteStatement(db, 'UPDATE hosted_sites SET message_sent_at = ?, message_sent_kind = ?, updated_at = ? WHERE site_key = ?site', stamp, sentKey, stamp, key).run();
}

// --- what the site itself does ---------------------------------------------------------------------

// The site's state and stage, and daysLeft, live in lib/hosted-stage.ts (the cron reads them too).
export { siteState, stageFor, type SiteState } from './hosted-stage';
