import Stripe from 'stripe';
import { secretKeyMode } from './stripe-mode';

// The existing shop API and snapshot webhooks retain their pinned format.
export const STRIPE_SHOP_API_VERSION = '2025-02-24.acacia';
// Stripe's Accounts v2 API reference for the merchant and customer configurations.
export const STRIPE_CONNECT_API_VERSION = '2026-11-18.endive';

let cached: { key: string; client: Stripe } | undefined;

/**
 * The Stripe SDK for Stripe Connect calls, for a sandbox (sk_/rk_test_) or live (sk_/rk_live_) key. Which mode a Worker
 * may use is decided before a key gets here (lib/stripe-connect.ts connectConfig, lib/stripe-mode.ts).
 */
export function connectStripe(key: string): Stripe {
  if (!secretKeyMode(key)) throw new Error('Stripe Connect requires a secret or restricted key.');
  if (cached?.key === key) return cached.client;
  const client = new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient((...args) => fetch(...args)),
    maxNetworkRetries: 2,
    timeout: 6000,
    telemetry: false,
  });
  cached = { key, client };
  return client;
}
