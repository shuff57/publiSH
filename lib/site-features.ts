// Features a site owner switches themselves (Admin → Settings), stored in the site's own database (0143). Classes is
// the first, then selling on a site set up with nothing for sale. site() (lib/site.ts) reads the answers, so every
// page, menu, email and API follows the switches.
//
// Relative imports only: custom-worker.js bundles this file outside Next.js.
import { HOLD_MINUTES } from './classes';
import { cachedFeatures, FEATURES_TTL_MS, setFeatures, type FeatureOverrides } from './site-features-store';
import { SELLING_TERMS_VERSION, sellingTerms } from './selling-terms';
import type { Told } from './selling-client';
import { configuredSite, site } from './site';
import { toSql } from './zoned-time';

/** What is stored for this site. Null before migration 0143, or when the read fails. */
async function readFeatures(db: D1Database): Promise<FeatureOverrides | null> {
  try {
    const rows = (await db.prepare('SELECT name, enabled FROM site_features').all<{ name: string; enabled: number }>()).results ?? [];
    const out: FeatureOverrides = {};
    for (const r of rows) if (r.name === 'classes' || r.name === 'selling') out[r.name] = r.enabled === 1;
    return out;
  } catch {
    return null;
  }
}

/**
 * Brings this isolate's copy up to date (at most once every FEATURES_TTL_MS unless `force`). Never on publiSH's own
 * site. A failed read keeps what was there; with nothing yet, it is asked again next time rather than remembered.
 */
export async function loadSiteFeatures(db: D1Database, force = false, now = Date.now()): Promise<void> {
  const s = site();
  if (s.showcase) return;
  const have = cachedFeatures(s.key);
  if (!force && have && now - have.at < FEATURES_TTL_MS) return;
  const values = await readFeatures(db);
  if (values) setFeatures(s.key, values, now);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Why classes can't be switched off right now, or null. Switching off takes away the owner's class pages, so nothing
 * may be left to look after: a seat still to come, a pass with classes or time left, or money still to be given back.
 */
export async function classesStillInUse(db: D1Database, now = new Date()): Promise<string | null> {
  const at = toSql(now);
  const [bookings, passes, owedBookings, owedPasses] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings b
          WHERE (b.status = 'booked' OR (b.status = 'pending_payment' AND b.created_at > datetime('now', '-${HOLD_MINUTES} minutes')))
            AND EXISTS (SELECT 1 FROM class_dates d WHERE d.class_id = b.class_id AND (b.date_id IS NULL OR d.id = b.date_id)
                          AND d.cancelled_at IS NULL AND d.ends_at > ?)`
      )
      .bind(at)
      .first<{ n: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM class_passes p
          WHERE p.status = 'refunding'
             -- A pass being paid for can still go through hours later (as account deletion allows, lib/account-deletion.ts).
             OR (p.status = 'pending_payment' AND p.created_at > datetime('now', '-1 day'))
             OR (p.status = 'active' AND (
                  (p.kind = 'pack' AND (SELECT COALESCE(SUM(m.credits), 0) FROM class_pass_moves m WHERE m.pass_id = p.id) > 0)
               OR (p.kind = 'term' AND (p.ends_at IS NULL OR p.ends_at > ?))))`
      )
      .bind(at)
      .first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE refund_failed = 1').first<{ n: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM class_passes
          WHERE refund_failed = 1 OR (status = 'cancelled' AND paid_late_at IS NOT NULL AND refunded_cents < price_cents + tax_cents)`
      )
      .first<{ n: number }>(),
  ]);
  const owed = (owedBookings?.n ?? 0) + (owedPasses?.n ?? 0);
  const parts = [
    bookings?.n ? `${plural(bookings.n, 'booking is', 'bookings are')} still to come` : '',
    passes?.n ? `${plural(passes.n, 'class pass is', 'class passes are')} still in use` : '',
    owed ? `${plural(owed, 'refund is', 'refunds are')} still to be made` : '',
  ].filter(Boolean);
  return parts.length ? `You can’t switch classes off yet: ${parts.join(' and ')}. Cancel or refund first, or wait until the days are over.` : null;
}

const UPSERT = `INSERT INTO site_features (name, enabled, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`;

/** This isolate uses a switch just made at once, keeping the other switches as the database has them. */
async function remember(db: D1Database, name: keyof FeatureOverrides, on: boolean, now: Date): Promise<void> {
  const current = (await readFeatures(db)) ?? cachedFeatures(site().key)?.values;
  setFeatures(site().key, { ...current, [name]: on }, now.getTime());
}

export type SwitchResult = { ok: true; classes: boolean } | { ok: false; error: string };

/** Switches classes on or off and makes this isolate use it at once. */
export async function setClasses(db: D1Database, on: boolean, now = new Date()): Promise<SwitchResult> {
  if (site().showcase) return { ok: false, error: 'This site has no classes to switch.' };
  try {
    if (!on) {
      const why = await classesStillInUse(db, now);
      if (why) return { ok: false, error: why };
    }
    await db.prepare(UPSERT).bind('classes', on ? 1 : 0, now.toISOString()).run();
  } catch (err) {
    console.error('[features] save failed', err instanceof Error ? err.name : 'error');
    return { ok: false, error: 'That couldn’t be saved just now, and nothing changed. Try again.' };
  }
  await remember(db, 'classes', on, now);
  return { ok: true, classes: on };
}

/** Why this site has no selling switch, or null when it has one. */
export function sellingUnavailable(): string | null {
  const c = configuredSite();
  if (site().showcase || !c.noShop) return 'This site has no selling switch.';
  // Its terms page comes from another app, which wouldn't say anything about buying.
  if (c.otherPaths?.includes('/terms')) return 'Another app writes this site’s terms page. Ask Left Hand Dev to set up selling.';
  return null;
}

/**
 * A Terms or Privacy page the owner edited is shown instead of the ready-made one (lib/policy-docs.ts), so one written
 * while nothing was sold would go on saying so. Not while Left Hand Dev's lock shows the ready-made page anyway.
 */
async function ownWordingInTheWay(db: D1Database): Promise<string | null> {
  if (site().policyLock) return null;
  const own = await db.prepare(`SELECT COUNT(*) AS n FROM policy_docs WHERE page IN ('terms', 'privacy')`).first<{ n: number }>();
  return own?.n
    ? 'You have your own wording on your Terms or Privacy page, written before you sold anything. Go back to the ready-made wording (Policies), switch selling on, then edit it again.'
    : null;
}

/** Why selling can't be switched off right now, or null: nothing a buyer is waiting for or holds may be left behind. */
export async function sellingStillInUse(db: D1Database, now = new Date()): Promise<string | null> {
  const count = async (sql: string, ...values: unknown[]) => (await db.prepare(sql).bind(...values).first<{ n: number }>())?.n ?? 0;
  const [orders, quotes, cards, buying, unissued, owed, recent, disputes] = await Promise.all([
    count(
      `SELECT COUNT(*) AS n FROM orders
        WHERE status IN ('pending', 'processing', 'ready_for_pickup', 'shipped', 'out_for_delivery')
           OR (status = 'pending_payment' AND created_at > datetime('now', '-1 day'))`
    ),
    count(`SELECT COUNT(*) AS n FROM quotes WHERE status = 'open' AND expires_at > ?`, toSql(now)),
    count(`SELECT COUNT(*) AS n FROM gift_cards c WHERE c.status IN ('active', 'frozen') AND (SELECT COALESCE(SUM(m.cents), 0) FROM gift_card_moves m WHERE m.card_id = c.id) > 0`),
    count(`SELECT COUNT(*) AS n FROM gift_card_purchases WHERE status = 'pending_payment' AND created_at > datetime('now', '-1 day')`),
    // Paid for, and the card or top-up not written yet.
    count(`SELECT COUNT(*) AS n FROM gift_card_purchases p WHERE p.status = 'paid' AND NOT EXISTS (SELECT 1 FROM gift_card_moves m WHERE m.purchase_id = p.id)`),
    // A first-order discount promised back and not given yet (lib/first-order.ts).
    count(`SELECT COUNT(*) AS n FROM first_order_claims WHERE state = 'pending'`),
    // Just delivered: the buyer can still report damage, and the owner needs the order pages to put it right.
    count(`SELECT COUNT(*) AS n FROM orders WHERE status = 'delivered' AND COALESCE(delivered_at, updated_at, created_at) > datetime('now', '-30 days')`),
    // A card dispute still being decided, on an order or a gift card.
    count(`SELECT (SELECT COUNT(*) FROM stripe_connect_disputes WHERE closed = 0) + (SELECT COUNT(*) FROM gift_card_disputes WHERE state = 'open') AS n`),
  ]);
  const parts = [
    orders ? `${plural(orders, 'order is', 'orders are')} still open` : '',
    quotes ? `${plural(quotes, 'quote is', 'quotes are')} still waiting to be paid` : '',
    cards ? `${plural(cards, 'gift card has', 'gift cards have')} money left` : '',
    buying + unissued ? `${plural(buying + unissued, 'gift card is', 'gift cards are')} being paid for or sent` : '',
    owed ? `${plural(owed, 'refund is', 'refunds are')} still to be made` : '',
    recent ? `${plural(recent, 'order delivered in the last 30 days', 'orders delivered in the last 30 days')} can still be returned` : '',
    disputes ? `${plural(disputes, 'card dispute is', 'card disputes are')} still open` : '',
  ].filter(Boolean);
  return parts.length ? `You can’t switch selling off yet: ${parts.join(' and ')}. Finish or refund what’s open, and wait 30 days after your last delivery.` : null;
}

export type SellingResult = { ok: true; selling: boolean } | { ok: false; error: string };

/**
 * Switches selling. publiSH records the agreement and moves the plan first (`tell`, lib/selling-client.ts); the site
 * changes only once it has, so a site never sells without an accepted price.
 */
export async function setSelling(
  db: D1Database,
  change: { on: boolean; by: string; version: string },
  tell: (c: { on: boolean; by: string; version: string }) => Promise<Told>,
  now = new Date()
): Promise<SellingResult> {
  const why = sellingUnavailable();
  if (why) return { ok: false, error: why };
  if (change.on && change.version !== SELLING_TERMS_VERSION) return { ok: false, error: 'The price wording changed. Reload the page and read it again.' };
  try {
    const busy = change.on ? await ownWordingInTheWay(db) : await sellingStillInUse(db, now);
    if (busy) return { ok: false, error: busy };
    // Before publiSH is told: a database without the tables must not leave the two disagreeing.
    await db.prepare('SELECT 1 FROM site_features, plan_acceptances LIMIT 1').first();
    const told = await tell(change);
    if (!told.ok) return told;
    await db.batch([
      db.prepare(UPSERT).bind('selling', change.on ? 1 : 0, now.toISOString()),
      db
        .prepare('INSERT INTO plan_acceptances (site_key, plan, accepted_by, terms, terms_version, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(site().key, change.on ? 'shop' : 'site', change.by, change.on ? sellingTerms().join('\n') : 'Selling switched off.', SELLING_TERMS_VERSION, now.toISOString()),
    ]);
  } catch (err) {
    console.error('[features] selling save failed', err instanceof Error ? err.name : 'error');
    return { ok: false, error: 'That couldn’t be saved just now. Try again.' };
  }
  await remember(db, 'selling', change.on, now);
  return { ok: true, selling: change.on };
}
