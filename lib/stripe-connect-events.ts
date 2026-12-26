import { connectSeller, connectSellerRow, withConnectDatabase } from './stripe-connect-store';
import { refreshConnectStatus } from './stripe-connect';
import { handleShopStripeEvent, type ShopStripeEvent } from './stripe-shop-events';
import { BROKER_TRANSPORT } from './stripe-broker-client';
import { usableMaster } from './handoff-secret';
import { connectModeAllowed, secretKeyMode, storedSellerMode, stripeEnv, UNKNOWN_SHOP_STAGE, withStripeEnv, workerStripeMode } from './stripe-mode';

type ThinAccountEvent = { object: 'v2.core.event'; id: string; type: string; livemode: boolean; related_object?: { id?: string } };
type ConnectEvent = ThinAccountEvent | ShopStripeEvent;
export type StripeWebhookEvent = { object?: string; id: string; type: string; livemode?: boolean };

export function parseStripeWebhook(body: string): StripeWebhookEvent | null {
  try {
    const event = JSON.parse(body);
    return typeof event?.type === 'string' && typeof event.id === 'string' ? event : null;
  } catch {
    return null;
  }
}

export const SNAPSHOT_EVENTS = [
  'payment_intent.succeeded', 'payment_intent.canceled', 'payment_intent.payment_failed',
  'charge.dispute.created', 'charge.dispute.closed', 'charge.refunded', 'charge.refund.updated', 'payout.failed',
] as const;
const snapshots = new Set<string>(SNAPSHOT_EVENTS);
export const THIN_EVENTS = ['v2.core.account.updated', 'v2.core.account[requirements].updated',
  'v2.core.account[configuration.merchant].capability_status_updated'] as const;

const accountNotice = (type: string) =>
  type === 'v2.core.account.updated' ||
  type === 'v2.core.account[requirements].updated' ||
  /^v2\.core\.account\[configuration\.[a-z_]+\]\.capability_status_updated$/.test(type);

/** Only forward the same connected-account events a shop can accept. */
export function routedConnectAccount(event: StripeWebhookEvent): string | null {
  const account = event.object === 'v2.core.event'
    ? accountNotice(event.type) && (event as ThinAccountEvent).related_object?.id
    : snapshots.has(event.type) && (event as ShopStripeEvent).account;
  return typeof account === 'string' && /^acct_[A-Za-z0-9]+$/.test(account) ? account : null;
}

export async function enqueueConnectEvent(db: D1Database, input: unknown, liveRelay = false): Promise<string | null> {
  const event = input as ConnectEvent;
  const seller = liveRelay ? await connectSellerRow(db) : await connectSeller(db);
  const livemode = liveRelay || workerStripeMode() === 'live';
  if (!seller?.account_id || event.livemode !== livemode || (storedSellerMode(seller) === 'live') !== livemode) return null;
  let payload: ConnectEvent;
  if ('object' in event && event.object === 'v2.core.event') {
    if (!accountNotice(event.type) || event.related_object?.id !== seller.account_id) return null;
    payload = { object: event.object, id: event.id, type: event.type, livemode, related_object: { id: seller.account_id } };
  } else {
    const snapshot = event as ShopStripeEvent;
    if (snapshot.account !== seller.account_id || !snapshots.has(snapshot.type)) return null;
    const object = snapshot.data?.object;
    if (!object?.id) return null;
    if (snapshot.type.startsWith('payment_intent.') && object.metadata?.publish_connect_seller !== seller.provision_key) return null;
    // Store only the accounting fields the existing shop handlers consume, never the full Stripe payload.
    const { id, amount, amount_received, amount_refunded, currency, payment_intent, status } = object;
    const metadata = Object.fromEntries(Object.entries(object.metadata ?? {}).filter(([key]) =>
      ['orderId', 'bookingId', 'classPassId', 'giftPurchaseId', 'class_pass_id', 'attempt'].includes(key),
    ));
    payload = {
      id: snapshot.id, type: snapshot.type, account: snapshot.account, livemode,
      data: { object: { id, amount, amount_received, amount_refunded, currency, payment_intent, status, metadata } },
    };
  }

  await db.prepare(`INSERT INTO stripe_connect_events (event_id, payload, next_attempt_at)
    VALUES (?, ?, ?) ON CONFLICT(event_id) DO NOTHING`).bind(event.id, JSON.stringify(payload), Date.now()).run();
  return event.id;
}

// A queued event can outlive a change of mode. Filter before the batch limit and again on the atomic claim,
// so the other mode can neither use up the batch nor acknowledge an event it cannot process.
export function liveConnectEventKey(env = stripeEnv()): string | null {
  return env.SHOP_ENV !== UNKNOWN_SHOP_STAGE && env.STRIPE_CONNECT_WEBHOOK_RELAY === 'publish' &&
    usableMaster(env.STRIPE_CONNECT_BROKER_KEY) ? BROKER_TRANSPORT : null;
}

function eventMode(key: string): 'true' | 'false' | null {
  if (key === BROKER_TRANSPORT) return liveConnectEventKey() ? 'true' : null;
  const mode = workerStripeMode();
  if (!connectModeAllowed() || secretKeyMode(key) !== mode) return null;
  return mode === 'live' ? 'true' : 'false'; // SQLite json_type for a boolean
}

export async function processConnectEvent(db: D1Database, key: string, id: string): Promise<boolean> {
  const mode = eventMode(key);
  if (!mode) return false;
  const now = Date.now();
  const claim = await db.prepare(`UPDATE stripe_connect_events
    SET attempts = attempts + 1, next_attempt_at = ?
    WHERE event_id = ? AND processed_at IS NULL AND next_attempt_at <= ?
      AND json_type(payload, '$.livemode') = ?
    RETURNING attempts, payload`)
    .bind(now + 5 * 60_000, id, now, mode).first<{ attempts: number; payload: string }>();
  if (!claim) return false;
  try {
    const bindings = stripeEnv();
    const bookkeeping = key === BROKER_TRANSPORT
      ? { ...bindings, SHOP_ENV: 'production', STRIPE_CONNECT_BOOKKEEPING: '1' }
      : bindings;
    await withStripeEnv(bookkeeping, () => withConnectDatabase(db, async () => {
      const event = JSON.parse(claim.payload) as ConnectEvent;
      const seller = await connectSeller(db);
      if (!seller?.account_id || eventMode(key) !== mode) throw new Error('The connected seller is unavailable for this event.');
      if ('object' in event && event.object === 'v2.core.event') {
        if (seller.account_id === event.related_object?.id) {
          await refreshConnectStatus(db, key, seller.account_id);
        }
      } else {
        const snapshot = event as ShopStripeEvent;
        if (seller.account_id === snapshot.account) {
          if (snapshot.type === 'payout.failed') {
            await db.prepare('UPDATE stripe_connect_seller SET payout_failed_at = CURRENT_TIMESTAMP WHERE account_id = ?').bind(snapshot.account).run();
          } else {
            if (snapshot.type === 'charge.dispute.created' || snapshot.type === 'charge.dispute.closed') {
              const dispute = snapshot.data.object;
              const closed = snapshot.type === 'charge.dispute.closed' ? 1 : 0;
              await db.prepare(`INSERT INTO stripe_connect_disputes (dispute_id, order_id, status, closed)
                SELECT ?, id, ?, ? FROM orders WHERE stripe_payment_intent_id = ?
                ON CONFLICT(dispute_id) DO UPDATE SET status = excluded.status, closed = excluded.closed
                WHERE stripe_connect_disputes.closed <= excluded.closed`)
                .bind(dispute.id, dispute.status ?? 'unknown', closed, dispute.payment_intent ?? null).run();
            }
            const res = await handleShopStripeEvent(snapshot, db);
            if (!res.ok) throw new Error(`Shop event handler returned ${res.status}`);
          }
        }
      }
    }));
    await db.prepare("UPDATE stripe_connect_events SET processed_at = ?, payload = '{}' WHERE event_id = ?")
      .bind(Date.now(), id).run();
    return true;
  } catch (error) {
    console.error('[stripe-connect] event will retry', id, error instanceof Error ? error.name : 'unknown');
    const delay = Math.min(60 * 60_000, 1000 * 2 ** Math.min(claim.attempts, 12));
    await db.prepare('UPDATE stripe_connect_events SET next_attempt_at = ? WHERE event_id = ? AND processed_at IS NULL')
      .bind(Date.now() + delay, id).run();
    return false;
  }
}

export async function retryConnectEvents(db: D1Database, key: string): Promise<void> {
  const mode = eventMode(key);
  if (!mode) return;
  const due = await db.prepare(`SELECT event_id FROM stripe_connect_events
    WHERE processed_at IS NULL AND next_attempt_at <= ? AND json_type(payload, '$.livemode') = ?
    ORDER BY next_attempt_at LIMIT 30`)
    .bind(Date.now(), mode).all<{ event_id: string }>();
  for (const event of due.results ?? []) await processConnectEvent(db, key, event.event_id);
}
