// Which Stripe mode a Worker's Stripe Connect runs in. The Worker decides, never the key: a production Worker
// (SHOP_ENV=production) is live, every other Worker (staging, showcase, local) is test. A key whose prefix names the
// other mode is refused (lib/stripe-connect.ts connectConfig), so a Worker can't be pointed at the wrong mode by
// pasting the wrong secret. Relative imports only: custom-worker.js imports this chain directly.
import { AsyncLocalStorage } from 'node:async_hooks';

export type StripeMode = 'live' | 'test';
type StripeEnv = Record<string, string | undefined>;
declare global {
  var __PUBLISH_STRIPE_ENV__: AsyncLocalStorage<StripeEnv> | undefined;
}
// The Worker entry and OpenNext's server handler bundle this module separately inside the same isolate.
const paymentEnv = globalThis.__PUBLISH_STRIPE_ENV__ ??= new AsyncLocalStorage<StripeEnv>();

export const stripeEnv = (): StripeEnv => paymentEnv.getStore() ?? process.env;
export const withStripeEnv = <T>(env: StripeEnv, run: () => T): T => paymentEnv.run(env, run);
export const UNKNOWN_SHOP_STAGE = 'stage-unknown';

/** The mode this Worker (or this request's stage, custom-worker.js) runs Stripe Connect in. */
export function workerStripeMode(env = stripeEnv()): StripeMode {
  return env.SHOP_ENV === 'production' ? 'live' : 'test';
}

export function connectModeAllowed(env = stripeEnv()): boolean {
  return env.SHOP_ENV !== UNKNOWN_SHOP_STAGE && (workerStripeMode(env) === 'test' || env.SITE !== 'showcase');
}

/** The mode a secret or restricted key (sk_/rk_) works in, or null for anything that isn't one. */
export function secretKeyMode(key: string | null | undefined): StripeMode | null {
  const m = /^(?:sk|rk)_(live|test)_[A-Za-z0-9_]+$/.exec(key ?? '');
  return m ? (m[1] as StripeMode) : null;
}

/** The mode a publishable key (pk_) works in, or null for anything that isn't one. */
export function publishableKeyMode(key: string | null | undefined): StripeMode | null {
  const m = /^pk_(live|test)_[A-Za-z0-9_]+$/.exec(key ?? '');
  return m ? (m[1] as StripeMode) : null;
}

/** The mode a stored Connect seller row was made in. Rows from before migration 0136 were all sandbox accounts. */
export function storedSellerMode(row: { mode?: string | null } | null | undefined): StripeMode {
  return row?.mode === 'live' ? 'live' : 'test';
}
