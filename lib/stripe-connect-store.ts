import { AsyncLocalStorage } from 'node:async_hooks';
import { getD1 } from './db';
import { connectModeAllowed, storedSellerMode, workerStripeMode, type StripeMode } from './stripe-mode';

export interface ConnectSeller {
  admin_id: number;
  provision_key: string;
  contact_email: string;
  country: string;
  website: string;
  display_name: string;
  account_id: string | null;
  card_status: string | null;
  payout_failed_at: string | null;
  /** The Stripe mode the account was made in (migration 0136); missing before it, when every row was sandbox. */
  mode?: StripeMode | null;
}

// Scheduled jobs have a Worker binding but no OpenNext request context.
const scheduledDatabase = new AsyncLocalStorage<D1Database>();

export function withConnectDatabase<T>(db: D1Database, run: () => T): T {
  return scheduledDatabase.run(db, run);
}

export function connectDatabase(): D1Database {
  return scheduledDatabase.getStore() ?? getD1();
}

/** The stored seller row whatever its mode: only for Settings' status and for onboarding. Shop code uses connectSeller. */
export async function connectSellerRow(db = connectDatabase()): Promise<ConnectSeller | null> {
  return db.prepare('SELECT * FROM stripe_connect_seller WHERE id = 1').first<ConnectSeller>();
}

/**
 * The shop's Connect seller, only when it was made in this Worker's Stripe mode (lib/stripe-mode.ts). A sandbox account
 * on a live Worker (or a live one on a test Worker) is never used: every caller then sees "no seller", which keeps
 * checkout closed (lib/stripe.ts connectedSeller throws) and drops its webhook events, until the seller sets up again.
 */
export async function connectSeller(db = connectDatabase()): Promise<ConnectSeller | null> {
  if (!connectModeAllowed()) return null;
  const row = await connectSellerRow(db);
  return row && storedSellerMode(row) === workerStripeMode() ? row : null;
}

export async function reserveConnectSeller(
  db: D1Database,
  seller: { adminId: number; email: string; country: string; website: string; name: string; mode: StripeMode }
): Promise<ConnectSeller> {
  // Reserve the creation key and immutable prefill before calling Stripe. Concurrent clicks reuse the same request.
  // A sandbox seller on a live Worker starts again from scratch in one statement ("Set up with Stripe again"): a new
  // creation key, no account. Never the other way: a live account is never dropped by a test Worker (the stage of a
  // client site can go back to preview), so a live row on a test Worker stays as it is and onboarding is refused.
  await db.prepare(`INSERT INTO stripe_connect_seller
    (id, admin_id, provision_key, contact_email, country, website, display_name, mode)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET admin_id = excluded.admin_id, provision_key = excluded.provision_key,
      contact_email = excluded.contact_email, country = excluded.country, website = excluded.website,
      display_name = excluded.display_name, mode = excluded.mode, account_id = NULL, card_status = NULL, payout_failed_at = NULL
    WHERE stripe_connect_seller.mode = 'test' AND excluded.mode = 'live'`)
    .bind(seller.adminId, crypto.randomUUID(), seller.email, seller.country, seller.website, seller.name, seller.mode)
    .run();
  const row = await connectSellerRow(db);
  if (!row || storedSellerMode(row) !== seller.mode) throw new Error('This shop’s Stripe account is live and can’t be used in test mode.');
  if (row.admin_id !== seller.adminId) throw new Error('This shop already has a Stripe Connect seller.');
  return row;
}

export async function assignConnectAccount(db: D1Database, seller: ConnectSeller, accountId: string, provisionKey = seller.provision_key): Promise<void> {
  const result = await db.prepare(`UPDATE stripe_connect_seller SET account_id = ?, provision_key = ?
    WHERE id = 1 AND (provision_key = ? OR provision_key = ?) AND (account_id IS NULL OR account_id = ?)`)
    .bind(accountId, provisionKey, seller.provision_key, provisionKey, accountId).run();
  if (result.meta.changes !== 1) throw new Error('Could not save the connected account.');
}
