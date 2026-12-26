import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// Monthly add-ons billed inside the hosting subscription (owner, 2026-12-12): a client with a ready monthly add-on ticked
// on the board pays for it on the same Stripe subscription and invoice as their hosting, never as a card charge of its
// own (its card fee would be more than the add-on costs). publiSH's own Worker only.
//
// The owner's answers (2026-12-12):
// 1. Stripe's default proration: adding or removing mid-period puts the exact part on the next regular invoice.
// 2. A yearly plan bills the add-on yearly at ten months' price (lib/hosting-plans.ts addOnPrice).
// 3. During the free trial (no subscription yet) a ticked add-on runs free; the subscription link includes it, so its
//    billing starts with the hosting's (lib/billing-stripe.ts createSubscriptionLink).
// 4. An item removed in Stripe's dashboard leaves the add-on on: the board says "on, not billed" with "Bill it again",
//    and nothing adds it back by itself ('held').
// 5. A price change reaches existing subscribers only when the owner presses "Apply new prices" (after the 30 days'
//    notice the terms promise); new subscribers get the new price at once. A month/year switch is followed at once, at
//    today's price for the new interval. "Bill it again" after a hold bills today's price too.
//
// HOW: syncAddonItems() reads the site's rows, then the subscription (one GET), and brings its add-on items in line with
// what is wanted: an add-on ready (ADD_ON_READY) and ticked, on a site that is a paying customer (or in its grace) with a
// subscription on record. Paused or taken down by the owner, or in a trial: none. Items are known by their add-on's Product
// (addonProductId), so the ones Checkout made count too. Every row write is compare-and-set against what the sync read,
// so a webhook that lands mid-sync (a hold, say) is never written over. The same sync any number of times gives the same
// items. It runs after the owner ticks, after Pause / Take down / Customer, from "Bill it again" and "Apply new prices",
// after a new subscription or a recovered payment (the webhook), and once a day for every subscription (the Worker's daily
// job, so anything a missed webhook left behind is put right).
//
// OVERDUE (owner, 2026-12-12, after review #114): while a client's payment is overdue and the lapse clock has paused or
// taken the site down, its ticked add-ons stay on the bill exactly as they are, like the hosting: nothing is removed or
// added. If they pay the overdue invoice they have paid for the add-on too; if they never do, Stripe cancels the
// subscription and its cancellation clears the rows. (Taking add-ons off and putting them back around a lapse could charge
// twice whenever a Stripe answer was lost.) An add-on unticked meanwhile still comes off. Every add, removal and
// replacement is prorated (owner's answer 1). The owner's changes while overdue (a re-tick, "Bill it again", "Apply new
// prices") wait, and the board says so; they happen at the first sync once the client pays: the webhook's, on the payment
// that ends the overdue, or the daily pass. A price move waits in addon_price_moves (migration 0109) until then. A free
// trial restarted on an overdue site is not overdue: its add-ons come off, prorated (owner, 2026-12-12).
//
// The webhook (app/api/publish/billing/webhook) records what Stripe says the subscription holds, past due included, and
// marks an add-on 'held' when its item disappeared without publiSH removing it. Each subscription keeps its own clock
// (billing_subscriptions.items_event_at): an event at or before the newest look (a sync's or an event's) changes nothing.
// A new subscription starts with no rows.
//
// RELATIVE IMPORTS ONLY, and no board code: the daily job imports this from the Worker entry (custom-worker.js).
import { StripeError, addSubscriptionItem, addonProductId, ensureAddonProduct, getSubscription, removeSubscriptionItem, stripeMode, subItems, type StripeOpts, type SubItem } from './billing-stripe';
import { ADD_ONS, ADD_ON_READY, addOnPrice, hostingPrice, type AddOn, type Interval } from './hosting-plans';
import type { MarketingClient } from './marketing';
import type { HostedSite } from './trials';

/** The add-ons with a monthly price: the only ones ever on a subscription. */
export const BILLED_ADDONS = (Object.keys(ADD_ONS) as AddOn[]).filter((a) => ADD_ONS[a].monthly !== null);

/** The add-on a Stripe Product id belongs to, or null for any other product (the hosting itself). */
export const addonOfProduct = (product: string): AddOn | null => BILLED_ADDONS.find((a) => addonProductId(a) === product) ?? null;

/**
 * adding: publiSH is adding its item. billed: on the subscription. removing: publiSH is removing it. held: removed in
 * Stripe's dashboard, never added back by itself.
 */
export type RowState = 'adding' | 'billed' | 'removing' | 'held';
const ROW_STATES: RowState[] = ['adding', 'billed', 'removing', 'held'];
export interface AddonRow {
  addon: AddOn;
  state: RowState;
  itemId: string;
}

type Ticks = Pick<MarketingClient, 'hashtag' | 'newsletters' | 'ownMail' | 'seo'>;
type SiteBilling = Pick<HostedSite, 'status' | 'billing' | 'stripeSubscriptionId'>;

/** The monthly add-ons the board has ticked for a client (the marketing flags' names to the price list's). */
export function tickedAddons(c: Ticks): AddOn[] {
  const out: AddOn[] = [];
  if (c.hashtag) out.push('hashtag');
  if (c.newsletters) out.push('newsletters');
  if (c.ownMail) out.push('mail');
  if (c.seo) out.push('seo');
  return out;
}

/**
 * The add-ons that should be on the subscription: ready, ticked, and only while the site is a customer whose
 * subscription is on record and paying (or in its 14 days' grace). A trial, a pause or a take-down: none.
 */
export function wantedAddons(site: SiteBilling, ticked: AddOn[], ready: Record<AddOn, boolean> = ADD_ON_READY): AddOn[] {
  if (site.status !== 'customer' || !site.stripeSubscriptionId || (site.billing !== 'active' && site.billing !== 'past_due')) return [];
  return BILLED_ADDONS.filter((a) => ready[a] && ticked.includes(a));
}

/**
 * A site that lapsed: its payment is overdue and the lapse clock (or the owner, ending the grace) paused it or took it
 * down. A free trial restarted on it is not lapsed (owner, 2026-12-12): no subscription is wanted then.
 */
export const lapsedSite = (site: Pick<HostedSite, 'status' | 'billing'>) => site.billing === 'past_due' && (site.status === 'paused' || site.status === 'taken_down');

export interface Present {
  addon: AddOn;
  itemId: string;
  interval: string;
  amount: number | null;
}

/** The subscription's add-on items, by add-on (anything else on it, the hosting, is left out). */
export function addonItems(items: SubItem[]): Present[] {
  const out: Present[] = [];
  for (const i of items) {
    const addon = addonOfProduct(i.product);
    if (addon) out.push({ addon, itemId: i.id, interval: i.interval, amount: i.amount });
  }
  return out;
}

/** The subscription's interval: the hosting item's (any item's if none is clearly the hosting). null if Stripe didn't say. */
export function intervalOf(items: SubItem[]): Interval | null {
  const hosting = items.find((i) => !addonOfProduct(i.product)) ?? items[0];
  return hosting?.interval === 'month' || hosting?.interval === 'year' ? hosting.interval : null;
}

export type Step =
  | { do: 'add'; addon: AddOn }
  /** On it on the wrong interval (or, with "Apply new prices", at an old price): a new item, then this one removed. */
  | { do: 'replace'; addon: AddOn; itemId: string }
  /** Remove an add-on that isn't wanted (its row goes 'removing', then away). */
  | { do: 'remove'; addon: AddOn; itemId: string }
  /** A second item for the same add-on: removed, the row left alone. */
  | { do: 'drop'; addon: AddOn; itemId: string }
  | { do: 'mark'; addon: AddOn; itemId: string }
  /** Billed before, its item gone, and publiSH didn't remove it: "on, not billed" (owner's answer 4). */
  | { do: 'hold'; addon: AddOn; itemId: string }
  | { do: 'forget'; addon: AddOn };

export interface PlanOptions {
  /** The site lapsed (lapsedSite): its ticked add-ons stay exactly as they are (OVERDUE, at the top of the file). */
  overdue?: boolean;
  /** "Apply new prices": an item at an old price is replaced at today's too (owner's answer 5); true for every add-on, or
   * only these (a waiting move, each add-on only while its applied price is still today's). */
  applyPrices?: boolean | AddOn[];
}

/**
 * What to do so the subscription holds exactly the wanted add-ons. Pure.
 * - Overdue (the lapse clock paused the site): a ticked add-on is left exactly as it is.
 * - Wanted and on it: the item on the right interval is noted as billed and any other dropped, one at today's price
 *   first (so a half-finished "Apply new prices" is never undone); with applyPrices only one at today's price is right.
 *   None right: the first replaced. Wanted, not on it: added if publiSH has no row for it or was adding or removing it; a
 *   billed one whose item is gone is held, never re-added (owner's answer 4, review #114); a held one stays held.
 * - Not wanted: every item for it removed. Its row is forgotten, except a 'held' add-on still ticked (paused, say), which
 *   stays so resuming never quietly bills what the owner took off in Stripe. Unticking forgets the hold.
 */
export function planSync(wanted: AddOn[], ticked: AddOn[], present: Present[], rows: AddonRow[], interval: Interval, opts: PlanOptions = {}): Step[] {
  const steps: Step[] = [];
  for (const addon of BILLED_ADDONS) {
    const items = present.filter((p) => p.addon === addon);
    const row = rows.find((r) => r.addon === addon);
    if (opts.overdue && ticked.includes(addon)) continue;
    if (wanted.includes(addon)) {
      const cents = (addOnPrice(addon, interval) ?? 0) * 100;
      const today = (p: Present) => p.interval === interval && p.amount === cents;
      const applying = opts.applyPrices === true || (Array.isArray(opts.applyPrices) && opts.applyPrices.includes(addon));
      const right = (p: Present) => p.interval === interval && (!applying || p.amount === cents);
      if (items.length) {
        const keep = items.find(today) ?? items.find(right);
        if (keep) {
          if (row?.state !== 'billed' || row.itemId !== keep.itemId) steps.push({ do: 'mark', addon, itemId: keep.itemId });
        } else steps.push({ do: 'replace', addon, itemId: items[0].itemId });
        const kept = keep ?? items[0];
        for (const extra of items) if (extra !== kept) steps.push({ do: 'drop', addon, itemId: extra.itemId });
      } else if (!row || row.state === 'adding' || row.state === 'removing') steps.push({ do: 'add', addon });
      else if (row.state === 'billed') steps.push({ do: 'hold', addon, itemId: row.itemId });
      continue;
    }
    for (const i of items) steps.push({ do: 'remove', addon, itemId: i.itemId });
    if (!items.length && row && !(row.state === 'held' && ticked.includes(addon))) steps.push({ do: 'forget', addon });
  }
  return steps;
}

/**
 * What the webhook writes when Stripe says what a subscription holds. Pure. An item on it is billed (adopting one made in
 * Stripe or by Checkout, and ending a hold); one publiSH is removing stays 'removing'. An add-on billed before and now gone,
 * which publiSH didn't remove, is 'held'. One being added, or held, and not on it is left as it is.
 */
export function afterStripeItems(rows: AddonRow[], present: { addon: AddOn; itemId: string }[]): Step[] {
  const steps: Step[] = [];
  for (const addon of BILLED_ADDONS) {
    const item = present.find((p) => p.addon === addon);
    const row = rows.find((r) => r.addon === addon);
    if (item) {
      if (row?.state === 'removing') continue;
      if (row?.state !== 'billed' || row.itemId !== item.itemId) steps.push({ do: 'mark', addon, itemId: item.itemId });
    } else if (row?.state === 'billed') steps.push({ do: 'hold', addon, itemId: row.itemId });
    else if (row?.state === 'removing') steps.push({ do: 'forget', addon });
  }
  return steps;
}

/** The subscription event that says what a subscription holds, as the webhook passes it on. */
export interface ItemsEvent {
  key: string;
  subscriptionId: string;
  items: SubItem[];
  ended: boolean;
  /** Stripe's time for the event, Unix seconds. */
  at: number;
}

/**
 * Whether a Stripe event says what one of our sites' CURRENT subscriptions holds (review #114: whatever the hosting rules
 * make of it, a past-due subscription or a hosting event older than the last included). Pure. `started`: the subscription
 * this same event starts (the ledger before it doesn't know it yet). An older subscription left live is not ours to read.
 */
export function itemsEvent(
  event: { type: string; created: number; data?: { object?: unknown } },
  ledger: Map<string, Pick<HostedSite, 'key' | 'stripeSubscriptionId'>>,
  started?: { key: string; subscriptionId: string }
): ItemsEvent | null {
  if (!/^customer\.subscription\.(created|updated|deleted)$/.test(event.type)) return null;
  const obj = (event.data?.object ?? {}) as { id?: unknown; status?: unknown; items?: { data?: unknown } | null };
  if (typeof obj.id !== 'string') return null;
  const key = [...ledger.values()].find((s) => s.stripeSubscriptionId === obj.id)?.key ?? (started?.subscriptionId === obj.id ? started.key : '');
  if (!key) return null;
  const ended = event.type === 'customer.subscription.deleted' || obj.status === 'canceled';
  if (!ended && !['active', 'trialing', 'past_due'].includes(String(obj.status))) return null;
  return { key, subscriptionId: obj.id, items: ended ? [] : subItems(obj.items?.data), ended, at: event.created };
}

type Db = D1Database;
const stamp = () => new Date().toISOString();
const changed = (res: unknown) => Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0) > 0;
const DAY_S = 86_400;
/** An 'adding' try older than this is not reused: Stripe keeps an idempotency key's answer, failures too, for a day. */
const ATTEMPT_REUSE_MS = 10 * 60_000;

export async function readAddonRows(db: Db, key: string): Promise<AddonRow[]> {
  const { results } = await siteStatement(db, 'SELECT addon, state, item_id FROM billing_addons WHERE site_key = ?site', key).all<{ addon: string; state: string; item_id: string }>();
  return (results ?? [])
    .filter((r) => (BILLED_ADDONS as string[]).includes(r.addon) && (ROW_STATES as string[]).includes(r.state))
    .map((r) => ({ addon: r.addon as AddOn, state: r.state as RowState, itemId: r.item_id ?? '' }));
}

/**
 * Compare-and-set one add-on's row: written only if it is still exactly `from` (null: no row), so nothing that changed it
 * since it was read (a webhook's hold, another sync) is written over. `to` null deletes it. Returns whether it was written.
 */
async function casRow(db: Db, key: string, addon: AddOn, from: Pick<AddonRow, 'state' | 'itemId'> | null, to: Pick<AddonRow, 'state' | 'itemId'> | null): Promise<boolean> {
  if (!from) {
    if (!to) return true;
    return changed(
      await siteStatement(db, 'INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?site, ?, ?, ?, ?) ON CONFLICT(site_key, addon) DO NOTHING', key, addon, to.state, to.itemId, stamp())
        .run()
    );
  }
  if (!to) return changed(await siteStatement(db, 'DELETE FROM billing_addons WHERE site_key = ?site AND addon = ? AND state = ? AND item_id = ?', key, addon, from.state, from.itemId).run());
  return changed(
    await siteStatement(db, 'UPDATE billing_addons SET state = ?, item_id = ?, updated_at = ? WHERE site_key = ?site AND addon = ? AND state = ? AND item_id = ?', to.state, to.itemId, stamp(), key, addon, from.state, from.itemId)
      .run()
  );
}

/** The webhook's write: the newest word (the clock decided that already), so not compare-and-set. */
async function setRow(db: Db, key: string, addon: AddOn, state: RowState, itemId: string): Promise<void> {
  await siteStatement(
    db,
    `INSERT INTO billing_addons (site_key, addon, state, item_id, updated_at) VALUES (?site, ?, ?, ?, ?)
       ON CONFLICT(site_key, addon) DO UPDATE SET state = excluded.state, item_id = excluded.item_id, updated_at = excluded.updated_at`,
    key, addon, state, itemId, stamp(),
  )
    .run();
}

/**
 * The name of this try to add an item (Stripe's idempotency key), and whether this sync claimed it itself (`mine`), or
 * null: don't add. It takes over only a row that may be added (none; removing; an 'adding' try with no name or older than
 * ATTEMPT_REUSE_MS; or exactly `from`, the item a replacement replaces). A live 'adding' try (a double click) lends its
 * name, so Stripe hands both the same item. A row billed or held meanwhile (another sync finished, a webhook's hold) is
 * never taken over: null (review #114).
 */
async function claimAdding(db: Db, key: string, addon: AddOn, from: Pick<AddonRow, 'state' | 'itemId'> | null = null): Promise<{ attempt: string; mine: boolean } | null> {
  const fresh = crypto.randomUUID();
  const now = Date.now();
  await siteStatement(db, "INSERT INTO billing_addons (site_key, addon, state, item_id, attempt, updated_at) VALUES (?site, ?, 'adding', '', ?, ?) ON CONFLICT(site_key, addon) DO NOTHING", key, addon, fresh, new Date(now).toISOString())
    .run();
  await siteStatement(
    db,
    `UPDATE billing_addons SET state = 'adding', item_id = '', attempt = ?, updated_at = ?
       WHERE site_key = ?site AND addon = ? AND (state = 'removing'
         OR (state = 'adding' AND (attempt = '' OR updated_at < ?))
         OR (state = ? AND item_id = ?))`,
    fresh, new Date(now).toISOString(), key, addon, new Date(now - ATTEMPT_REUSE_MS).toISOString(), from?.state ?? '', from?.itemId ?? '\u0000',
  )
    .run();
  const r = await siteStatement(db, 'SELECT state, attempt FROM billing_addons WHERE site_key = ?site AND addon = ?', key, addon).first<{ state: string; attempt: string }>();
  return r?.state === 'adding' && r.attempt ? { attempt: r.attempt, mine: r.attempt === fresh } : null;
}

/**
 * A try that failed is never sent again under its name (Stripe would replay the failure): the next try gets a new one.
 * Only the sync that claimed the try drops it, and never on Stripe's 409 (the same key still in flight, another sync's
 * request): dropping a live try would let a third sync claim a fresh one and make a second item (review #114 follow-up).
 */
const dropAttempt = (db: Db, key: string, addon: AddOn, attempt: string) =>
  siteStatement(db, "UPDATE billing_addons SET attempt = '' WHERE site_key = ?site AND addon = ? AND state = 'adding' AND attempt = ?", key, addon, attempt).run();

/** The try's item, written only if its row is still this try's (a webhook may have written it already: just as good). */
const finishAdding = (db: Db, key: string, addon: AddOn, attempt: string, itemId: string) =>
  siteStatement(db, "UPDATE billing_addons SET state = 'billed', item_id = ?, updated_at = ? WHERE site_key = ?site AND addon = ? AND state = 'adding' AND attempt = ?", itemId, stamp(), key, addon, attempt).run();

/**
 * Notes the subscription, its interval ('' keeps the one known) and the time of this look (Unix seconds): later, older
 * events don't write over it. A different subscription than the one on record starts afresh: its clock and no rows (the
 * old one's 'billed' rows must never hold the new one's add-ons).
 */
async function saveSubscription(db: Db, key: string, subscriptionId: string, interval: Interval | '', at: number): Promise<void> {
  await forgetOtherSubscription(db, key, subscriptionId);
  await siteStatement(
    db,
    `INSERT INTO billing_subscriptions (site_key, subscription_id, billing_interval, items_event_at, updated_at) VALUES (?site, ?, ?, ?, ?)
       ON CONFLICT(site_key) DO UPDATE SET
         billing_interval = CASE WHEN excluded.billing_interval != '' THEN excluded.billing_interval WHEN billing_subscriptions.subscription_id = excluded.subscription_id THEN billing_subscriptions.billing_interval ELSE '' END,
         items_event_at = CASE WHEN billing_subscriptions.subscription_id = excluded.subscription_id THEN MAX(billing_subscriptions.items_event_at, excluded.items_event_at) ELSE excluded.items_event_at END,
         subscription_id = excluded.subscription_id, updated_at = excluded.updated_at`,
    key, subscriptionId, interval, at, stamp(),
  )
    .run();
}

/** If the site's rows belong to another subscription than this one, they go. */
async function forgetOtherSubscription(db: Db, key: string, subscriptionId: string): Promise<void> {
  const cur = await siteStatement(db, 'SELECT subscription_id FROM billing_subscriptions WHERE site_key = ?site', key).first<{ subscription_id: string }>();
  if (cur && cur.subscription_id !== subscriptionId) await siteStatement(db, 'DELETE FROM billing_addons WHERE site_key = ?site', key).run();
}

/** An add-on's price in cents today, a month and a year: what a price move moves it to. */
const priceNow = (a: AddOn): [number, number] => [(addOnPrice(a, 'month') ?? 0) * 100, (addOnPrice(a, 'year') ?? 0) * 100];

/** Today's prices, per add-on, as a note records them: what "Apply new prices" applied (review #122). */
export const priceTable = () => JSON.stringify(Object.fromEntries(BILLED_ADDONS.map((a) => [a, priceNow(a)])));

type PriceNote = Partial<Record<AddOn, [number, number]>>;

/** A note's prices, read defensively (null if it isn't one). */
function readNote(text: string | null): PriceNote | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: PriceNote = {};
    for (const [a, p] of Object.entries(v as Record<string, unknown>))
      if ((BILLED_ADDONS as string[]).includes(a) && Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number')) out[a as AddOn] = [p[0] as number, p[1] as number];
    return out;
  } catch {
    return null;
  }
}

/** Whether a note's price for this add-on is still today's: only then may the move happen (a newer change, still under
 * notice, would move it to prices the owner never applied). */
const stillToday = (note: PriceNote, a: AddOn) => {
  const p = note[a];
  const now = priceNow(a);
  return Boolean(p) && p![0] === now[0] && p![1] === now[1];
};

/** The price table "Apply new prices" left waiting for this site (overdue, or cut short by Stripe), or null. Before migration 0109: null. */
async function pricesPending(db: Db, key: string): Promise<string | null> {
  try {
    return (await siteStatement(db, 'SELECT prices FROM addon_price_moves WHERE site_key = ?site', key).first<{ prices: string }>())?.prices ?? null;
  } catch {
    return null;
  }
}

/** Notes a price move waiting for this site, at today's prices (a later Apply replaces an earlier note); `prices` overrides. */
const notePricesPending = (db: Db, key: string, prices: string = priceTable()) =>
  siteStatement(db, 'INSERT INTO addon_price_moves (site_key, prices, requested_at) VALUES (?site, ?, ?) ON CONFLICT(site_key) DO UPDATE SET prices = excluded.prices, requested_at = excluded.requested_at', key, prices, stamp())
    .run();
/**
 * A sync's own change to the note it read, compare-and-set on that note's text: a fresh note "Apply new prices" wrote
 * meanwhile is never deleted or overwritten, and a note another sync finished is never brought back (review #122).
 * `next` null deletes it.
 */
const settleNote = (db: Db, key: string, read: string, next: string | null) =>
  (next === null
    ? siteStatement(db, 'DELETE FROM addon_price_moves WHERE site_key = ?site AND prices = ?', key, read)
    : siteStatement(db, 'UPDATE addon_price_moves SET prices = ? WHERE site_key = ?site AND prices = ?', next, key, read)
  )
    .run()
    .catch(() => null);

/**
 * "Apply new prices": every site with a subscription is noted as waiting for today's prices, then synced; each sync that
 * moves a site's add-ons clears its note. An overdue site (or one Stripe said no to) keeps its note, so its first sync
 * after it pays (the webhook's or the daily pass's) moves it then (review #114 follow-up).
 */
export async function applyNewPrices(db: Db, o: StripeOpts): Promise<{ synced: number; failed: number; waiting: number }> {
  for (const key of (await subscribedSites(db)) ?? []) await notePricesPending(db, key);
  return syncAllAddonItems(db, o);
}

/** One site's billing state and ticks, read with plain queries (no board code). A missing row: nothing on record. */
async function readSite(db: Db, key: string): Promise<{ site: SiteBilling; ticked: AddOn[] }> {
  const h = await siteStatement(db, 'SELECT status, billing, stripe_subscription_id FROM hosted_sites WHERE site_key = ?site', key).first<{ status: string; billing: string; stripe_subscription_id: string }>();
  const m = await siteStatement(db, 'SELECT * FROM marketing_clients WHERE site_key = ?site', key).first<{ hashtag?: number; newsletters?: number; own_mail?: number; seo?: number }>();
  return {
    site: { status: (h?.status ?? 'preview') as HostedSite['status'], billing: (h?.billing ?? '') as HostedSite['billing'], stripeSubscriptionId: h?.stripe_subscription_id ?? '' },
    ticked: tickedAddons({ hashtag: !!m?.hashtag, newsletters: !!m?.newsletters, ownMail: !!m?.own_mail, seo: !!m?.seo }),
  };
}

export interface SyncResult {
  /** Why nothing was asked of Stripe ('' when it was). */
  skipped: '' | 'no_subscription' | 'not_live';
  /** The site's payment is overdue: its ticked add-ons were left as they are. */
  overdue: boolean;
  /** Something the owner asked for (a re-tick, "Bill it again", new prices) was put off until the client pays. */
  waiting: boolean;
  added: AddOn[];
  removed: AddOn[];
  /** Items moved to today's price or interval. */
  replaced: AddOn[];
}

export interface SyncOptions {
  ready?: Record<AddOn, boolean>;
  /** The clock (ms), for the look's time when Stripe's answer carries no Date. */
  now?: () => number;
  /** "Apply new prices" (owner's answer 5). */
  applyPrices?: boolean;
}

/**
 * Brings one site's subscription in line with its ticked, ready add-ons (see the top of the file). Throws on a Stripe or
 * database error part-way: every step is safe to run again, so the next sync (or "Bill it again") finishes the job.
 */
export async function syncAddonItems(db: Db, o: StripeOpts, key: string, opts: SyncOptions = {}): Promise<SyncResult> {
  const { site, ticked } = await readSite(db, key);
  const overdue = lapsedSite(site);
  const out: SyncResult = { skipped: '', overdue, waiting: false, added: [], removed: [], replaced: [] };
  // A waiting price move, add-on by add-on: each moves only while the price the owner applied is still today's; one changed
  // since (a newer change, still under notice) stays where it is. Other add-ons' prices don't matter (review #122).
  const noteText = await pricesPending(db, key);
  const note = readNote(noteText);
  const applyPrices: boolean | AddOn[] = opts.applyPrices ? true : note ? BILLED_ADDONS.filter((a) => stillToday(note, a)) : false;
  if (!site.stripeSubscriptionId) {
    if (noteText !== null) await settleNote(db, key, noteText, null);
    return { ...out, skipped: 'no_subscription' };
  }
  // The rows first, then Stripe: anything written after this read (a webhook's hold) makes this sync's writes miss.
  await forgetOtherSubscription(db, key, site.stripeSubscriptionId);
  const rows = await readAddonRows(db, key);
  const sub = await getSubscription(o, site.stripeSubscriptionId);
  // A subscription Stripe has ended (or never finished) can't take items; there is nothing to bill on it.
  if (!['active', 'trialing', 'past_due'].includes(sub.status)) {
    if (noteText !== null) await settleNote(db, key, noteText, null);
    return { ...out, skipped: 'not_live' };
  }
  const interval = intervalOf(sub.items);
  if (!interval) throw new Error('subscription_interval_unknown');
  // The look's time on Stripe's own clock (its Date header), so a Worker clock running slow can't let an event older than
  // this look through as newer. Without the header, or one more than a day off ours (it would freeze the clock), ours.
  const workerNow = Math.floor((opts.now ?? Date.now)() / 1000);
  await saveSubscription(db, key, sub.id, interval, sub.at !== null && Math.abs(sub.at - workerNow) <= DAY_S ? sub.at : workerNow);
  const rowOf = (addon: AddOn) => rows.find((r) => r.addon === addon) ?? null;
  /** Adds an item under a claimed try, at today's price; false if the row couldn't be claimed (another writer has it). */
  const add = async (addon: AddOn, from: Pick<AddonRow, 'state' | 'itemId'> | null = null): Promise<boolean> => {
    const claim = await claimAdding(db, key, addon, from);
    if (!claim) return false;
    await ensureAddonProduct(o, addon);
    let item: { id: string };
    try {
      item = await addSubscriptionItem(o, { subscriptionId: sub.id, addOn: addon, interval, siteKey: key, attempt: claim.attempt });
    } catch (err) {
      // Only a definite refusal (a 4xx from Stripe, not 409's "still in flight") frees the name for a new try. Anything
      // unclear (a lost answer, a 5xx) may have made the item: the name stays, and ages out after ATTEMPT_REUSE_MS.
      const refused = err instanceof StripeError && err.status >= 400 && err.status < 500 && err.status !== 409;
      if (claim.mine && refused) await dropAttempt(db, key, addon, claim.attempt).catch(() => {});
      throw err;
    }
    await finishAdding(db, key, addon, claim.attempt, item.id);
    return true;
  };
  const ready = opts.ready ?? ADD_ON_READY;
  const present = addonItems(sub.items);
  const steps = planSync(wantedAddons(site, ticked, ready), ticked, present, rows, interval, { overdue, applyPrices });
  // Put off: a charge the sync would add or move for a ticked add-on if the site were a paying customer, while it is
  // overdue (a re-tick, "Bill it again", new prices). An untick comes off at once, so it isn't counted.
  if (overdue)
    out.waiting = planSync(BILLED_ADDONS.filter((a) => ready[a] && ticked.includes(a)), ticked, present, rows, interval, { applyPrices }).some(
      (s) => (s.do === 'add' || s.do === 'replace') && ticked.includes(s.addon)
    );
  for (const s of steps) {
    const row = rowOf(s.addon);
    if (s.do === 'add') {
      if (await add(s.addon)) out.added.push(s.addon);
    } else if (s.do === 'replace') {
      // The new item first (claimed over the row as read), then the old one: a failure in between leaves the right one,
      // which the next sync keeps (it prefers an item already right) while dropping the other. A row another sync is
      // adding right now is never taken over: its try lends its name instead (Stripe's 409 while it runs).
      if (await add(s.addon, row?.state === 'adding' ? null : row)) {
        await removeSubscriptionItem(o, s.itemId);
        out.replaced.push(s.addon);
      }
    } else if (s.do === 'remove') {
      if (!(await casRow(db, key, s.addon, row, { state: 'removing', itemId: s.itemId }))) continue;
      await removeSubscriptionItem(o, s.itemId);
      await casRow(db, key, s.addon, { state: 'removing', itemId: s.itemId }, null);
      out.removed.push(s.addon);
    } else if (s.do === 'drop') await removeSubscriptionItem(o, s.itemId);
    else if (s.do === 'mark') await casRow(db, key, s.addon, row, { state: 'billed', itemId: s.itemId });
    else if (s.do === 'hold') await casRow(db, key, s.addon, row, { state: 'held', itemId: '' });
    else if (s.do === 'forget') await casRow(db, key, s.addon, row, null);
  }
  // A waiting move, once the steps ran (not overdue): what's done goes, and so does what can't happen any more (a price
  // changed since); a move planned but not made (another sync had the row) stays for the next sync. While overdue the note
  // stays as it is, so it happens after the client pays.
  // (A note that can't be read is dropped the same way.) Every change is compare-and-set on the text read.
  if (noteText !== null && !overdue) {
    const planned = steps.filter((s) => s.do === 'replace').map((s) => s.addon);
    const left = note ? Object.fromEntries((Object.keys(note) as AddOn[]).filter((a) => stillToday(note, a) && planned.includes(a) && !out.replaced.includes(a)).map((a) => [a, note[a]])) : {};
    const next = Object.keys(left).length ? JSON.stringify(left) : null;
    if (next !== noteText) await settleNote(db, key, noteText, next);
  } else if (opts.applyPrices && overdue) await notePricesPending(db, key).catch(() => null);
  return out;
}

/** "Bill it again" (owner's answer 4): forgets the site's holds, so the next sync adds those add-ons back. */
export async function clearHolds(db: Db, key: string): Promise<void> {
  await siteStatement(db, "DELETE FROM billing_addons WHERE site_key = ?site AND state = 'held'", key).run();
}

/**
 * What a subscription event says the subscription holds (the webhook): the interval, and each add-on's row brought in
 * line. An event at or before the newest look at this subscription (a sync's, or another event's) changes nothing: false
 * (review #114: a stale event from the same second must not mark, hold or forget). A cancelled subscription holds no
 * items: its rows go, with no hold. A new subscription's first event starts with no rows.
 */
export async function recordStripeItems(db: Db, e: ItemsEvent): Promise<boolean> {
  // A cancellation ends it whatever the clock says (the subscription holds nothing any more): its rows go.
  if (e.ended) {
    await siteStatement(db, 'DELETE FROM billing_addons WHERE site_key = ?site', e.key).run();
    await saveSubscription(db, e.key, e.subscriptionId, '', e.at);
    return true;
  }
  const cur = await siteStatement(db, 'SELECT subscription_id, items_event_at FROM billing_subscriptions WHERE site_key = ?site', e.key).first<{ subscription_id: string; items_event_at: number }>();
  const same = cur?.subscription_id === e.subscriptionId;
  if (cur && same && e.at <= Number(cur.items_event_at)) return false;
  // The subscription and its clock first: a different subscription than the one on record clears the old one's rows
  // here, BEFORE this event's rows are written (never after: they'd go with them).
  await saveSubscription(db, e.key, e.subscriptionId, intervalOf(e.items) ?? '', e.at);
  for (const s of afterStripeItems(await readAddonRows(db, e.key), addonItems(e.items))) {
    if (s.do === 'mark') await setRow(db, e.key, s.addon, 'billed', s.itemId);
    else if (s.do === 'hold') await setRow(db, e.key, s.addon, 'held', '');
    else if (s.do === 'forget') await siteStatement(db, 'DELETE FROM billing_addons WHERE site_key = ?site AND addon = ?', e.key, s.addon).run();
  }
  return true;
}

/** The owner's Stripe account, if its key is set (PUBLISH_STRIPE_SECRET_KEY); null otherwise. */
export function ownerStripe(env: Record<string, unknown> = process.env as Record<string, unknown>): StripeOpts | null {
  const key = typeof env.PUBLISH_STRIPE_SECRET_KEY === 'string' ? env.PUBLISH_STRIPE_SECRET_KEY : '';
  return key && stripeMode(key) ? { key } : null;
}

/**
 * After a change that can move a site's add-on billing (a tick, Pause / Take down / Customer, "Bill it again", a new
 * subscription, the payment that ends an overdue). 'off': billing isn't set up (no key), nothing asked. 'waiting': done,
 * but something the owner asked for waits until the overdue client pays (the board says so). 'failed': Stripe or the
 * database said no part-way; running it again finishes the job (the daily pass does). Only the error's name is logged.
 */
export async function syncAfterChange(db: Db, key: string, o: StripeOpts | null = ownerStripe(), opts: SyncOptions = {}): Promise<'ok' | 'off' | 'failed' | 'waiting'> {
  if (!o) return 'off';
  try {
    return (await syncAddonItems(db, o, key, opts)).waiting ? 'waiting' : 'ok';
  } catch (err) {
    console.error('[billing] add-on items not synced', err instanceof Error ? err.name : 'error');
    return 'failed';
  }
}

/** Every site with a subscription on record. */
async function subscribedSites(db: Db): Promise<string[] | null> {
  try {
    return ((await db.prepare("SELECT site_key FROM hosted_sites WHERE stripe_subscription_id != ''").bind().all<{ site_key: string }>()).results ?? []).map((r) => resolveSiteKey(r.site_key));
  } catch {
    return null;
  }
}

/**
 * Every subscription synced: the daily pass (the Worker's daily job), so anything a missed webhook left behind is put right
 * (an overdue site's add-ons are left as they are); and, with applyPrices, "Apply new prices". One site failing never stops
 * the others.
 */
export async function syncAllAddonItems(db: Db, o: StripeOpts | null, opts: SyncOptions = {}): Promise<{ synced: number; failed: number; waiting: number }> {
  const done = { synced: 0, failed: 0, waiting: 0 };
  if (!o) return done;
  for (const key of (await subscribedSites(db)) ?? []) {
    const r = await syncAfterChange(db, key, o, opts);
    if (r === 'failed' || r === 'off') done.failed++;
    else {
      done.synced++;
      if (r === 'waiting') done.waiting++;
    }
  }
  return done;
}

/** How many sites have an add-on on their subscription: the "Apply new prices" confirm names them. */
export async function billedSiteCount(db: Db): Promise<number> {
  try {
    const r = await db.prepare("SELECT COUNT(DISTINCT site_key) AS n FROM billing_addons WHERE state = 'billed'").bind().first<{ n: number }>();
    return Number(r?.n ?? 0);
  } catch {
    return 0;
  }
}

/** One ticked monthly add-on as the board shows it. */
export interface AddonLine {
  addon: AddOn;
  name: string;
  /** Its price for this subscription's interval (dollars), or the monthly price when there's no subscription. */
  price: number;
  /** billed: on the subscription. overdue: still on the bill while the payment is overdue (the lapse clock paused the
   * site). free: the trial (no subscription yet). manual: a customer billed by hand, not on Stripe. paused: not billed
   * while the site isn't a paying customer. held: removed in Stripe ("on, not billed"). pending: not on it yet. */
  state: 'billed' | 'overdue' | 'free' | 'manual' | 'paused' | 'held' | 'pending';
}

export interface AddonBilling {
  /** The subscription's interval as Stripe last said, or null (no subscription, or not read yet). */
  interval: Interval | null;
  lines: AddonLine[];
  /** Hosting plus billed add-ons, per interval, in dollars; null without a subscription and interval on record. */
  total: number | null;
  hosting: number | null;
  /** Some ticked add-on isn't billed but could be: the board offers "Bill it again" / "Bill now". */
  canBill: boolean;
}

/**
 * The board's view of one site's add-on billing. Pure. Prices are today's (a subscriber not yet moved may pay less).
 * `hosting` is today's monthly price only: a Shop's share of its sales is never on the subscription (it is a Stripe
 * application fee on each sale), and a Shop that subscribed before 2026-12-19 still pays $39 in Stripe until the owner
 * moves that subscription at its renewal (lib/hosting-plans.ts).
 */
export function addonBilling(
  site: Pick<HostedSite, 'status' | 'billing' | 'plan' | 'stripeSubscriptionId'>,
  client: Ticks,
  rows: AddonRow[],
  interval: Interval | null,
  ready: Record<AddOn, boolean> = ADD_ON_READY
): AddonBilling {
  const ticked = tickedAddons(client).filter((a) => ready[a]);
  const hasSub = Boolean(site.stripeSubscriptionId);
  // Billable now: what wantedAddons asks for (a paying customer with a subscription on record).
  const live = hasSub && site.status === 'customer' && (site.billing === 'active' || site.billing === 'past_due');
  const lines: AddonLine[] = ticked.map((addon) => {
    const row = rows.find((r) => r.addon === addon);
    const price = addOnPrice(addon, interval ?? 'month') ?? 0;
    const state: AddonLine['state'] = !hasSub
      ? site.status === 'customer'
        ? 'manual'
        : 'free'
      : row?.state === 'held'
        ? 'held'
        : lapsedSite(site) && row?.state === 'billed'
          ? 'overdue'
          : !live
            ? 'paused'
            : row?.state === 'billed'
              ? 'billed'
              : 'pending';
    return { addon, name: ADD_ONS[addon].name, price, state };
  });
  const hosting = hasSub && interval && (site.plan === 'site' || site.plan === 'shop') ? hostingPrice(site.plan, interval) : null;
  const billed = lines.filter((l) => l.state === 'billed' || l.state === 'overdue').reduce((t, l) => t + l.price, 0);
  return { interval, lines, hosting, total: hosting === null ? null : hosting + billed, canBill: lines.some((l) => l.state === 'held' || l.state === 'pending') };
}

/** Every site's rows and interval, for the board (one read each). */
export async function readAddonBilling(db: Db): Promise<{ rows: Map<string, AddonRow[]>; intervals: Map<string, Interval> }> {
  const rows = new Map<string, AddonRow[]>();
  const intervals = new Map<string, Interval>();
  try {
    const r = await db.prepare('SELECT site_key, addon, state, item_id FROM billing_addons').bind().all<{ site_key: string; addon: string; state: string; item_id: string }>();
    for (const x of r.results ?? []) {
      if (!(BILLED_ADDONS as string[]).includes(x.addon) || !(ROW_STATES as string[]).includes(x.state)) continue;
      const key = resolveSiteKey(x.site_key);
      const list = rows.get(key) ?? [];
      list.push({ addon: x.addon as AddOn, state: x.state as RowState, itemId: x.item_id ?? '' });
      rows.set(key, list);
    }
    const s = await db.prepare('SELECT site_key, billing_interval FROM billing_subscriptions').bind().all<{ site_key: string; billing_interval: string }>();
    for (const x of s.results ?? []) if (x.billing_interval === 'month' || x.billing_interval === 'year') intervals.set(resolveSiteKey(x.site_key), x.billing_interval);
  } catch {
    // Before migration 0107: nothing billed yet.
  }
  return { rows, intervals };
}
