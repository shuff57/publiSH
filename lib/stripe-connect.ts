import type Stripe from 'stripe';
import { assignConnectAccount, connectDatabase, connectSeller, connectSellerRow, reserveConnectSeller, type ConnectSeller } from './stripe-connect-store';
import { connectStripe, STRIPE_CONNECT_API_VERSION } from './stripe-sdk';
import { connectModeAllowed, publishableKeyMode, secretKeyMode, storedSellerMode, stripeEnv, workerStripeMode, type StripeMode } from './stripe-mode';
import { BROKER_TRANSPORT, callStripeBroker, stripeBrokerReady } from './stripe-broker-client';
import { usableMaster } from './handoff-secret';

const STRIPE_CONNECT_BINDINGS = [
  'STRIPE_CONNECT_SECRET_KEY', 'STRIPE_CONNECT_PUBLISHABLE_KEY', 'STRIPE_CONNECT_WEBHOOK_SECRET',
  'STRIPE_CONNECT_THIN_SECRET', 'STRIPE_CONNECT_SELLER_EMAIL', 'STRIPE_CONNECT_SELLER_COUNTRY', 'STRIPE_CONNECT_SELLER_WEBSITE',
] as const;

/**
 * The Worker's Stripe Connect settings, or null when it has none (no STRIPE_CONNECT_* binding at all).
 *
 * One set of binding names for both modes. The MODE comes from the Worker (lib/stripe-mode.ts: SHOP_ENV=production is
 * live, anything else is test), and each key must be a key of that mode or it is dropped:
 * - live sites: only sk_/rk_live_ and pk_live_ keys.
 * - staging, showcase, local: only sk_/rk_test_ and pk_test_ keys; a live key is dropped.
 * The two signing secrets carry no mode of their own. On a live Worker they are given out only with a live secret key,
 * so a production Worker holding sandbox keys keeps all four null, exactly as before; webhook events are held to the
 * mode by their own livemode flag (app/api/stripe/webhook/route.ts, lib/stripe-connect-events.ts).
 */
export function connectConfig(env = stripeEnv()) {
  if (!(env.SHOP_ENV === 'production' && env.STRIPE_CONNECT_WEBHOOK_RELAY === 'publish') &&
    !STRIPE_CONNECT_BINDINGS.some((binding) => Boolean(env[binding]))) return null;
  const key = env.STRIPE_CONNECT_SECRET_KEY ?? '';
  const pk = env.STRIPE_CONNECT_PUBLISHABLE_KEY ?? '';
  const mode: StripeMode = workerStripeMode(env);
  const relay = mode === 'live' && env.STRIPE_CONNECT_WEBHOOK_RELAY === 'publish';
  // Keep a configured but disabled Connect account distinct from a legacy shop. Never fall back to legacy keys.
  const allowed = connectModeAllowed(env);
  const relayReady = relay && usableMaster(env.STRIPE_CONNECT_BROKER_KEY);
  // Only the platform calls Stripe in live mode. The transport selector is never an API credential.
  const secretKey = !allowed ? null : relayReady ? BROKER_TRANSPORT : mode === 'test' && secretKeyMode(key) === 'test' ? key : null;
  const signing = allowed && mode === 'test';
  return {
    mode,
    secretKey,
    publishableKey: allowed && publishableKeyMode(pk) === mode ? pk : null,
    webhookSecret: signing ? env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim() || null : null,
    thinSecret: signing ? env.STRIPE_CONNECT_THIN_SECRET?.trim() || null : null,
    relay,
    relayReady,
    email: (env.STRIPE_CONNECT_SELLER_EMAIL ?? '').trim().toLowerCase(),
    country: (env.STRIPE_CONNECT_SELLER_COUNTRY ?? '').trim().toLowerCase(),
    website: env.STRIPE_CONNECT_SELLER_WEBSITE ?? '',
  };
}

type ConnectConfig = NonNullable<ReturnType<typeof connectConfig>>;

/** New payments need both event destinations. Existing payments can still be looked up and refunded. */
export function connectPaymentsConfigured(config: ConnectConfig): boolean {
  return Boolean(stripeEnv().STRIPE_CONNECT_BOOKKEEPING !== '1' && config.secretKey && config.publishableKey &&
    (config.relay ? config.relayReady : config.webhookSecret && config.thinSecret));
}

/**
 * Settings, Go Live and account events update this capability. Use the last confirmed state for the cart and
 * before reserving an order, without calling Stripe on a page view. Payment creation checks with Stripe again.
 */
export async function connectCheckoutAccount(config: ConnectConfig): Promise<string | null> {
  if (!connectPaymentsConfigured(config)) return null;
  const seller = await connectSeller().catch(() => null);
  if (seller?.card_status !== 'active' || !seller.account_id) return null;
  if (config.relay && !await stripeBrokerReady(seller.account_id)) return null;
  return seller.account_id;
}

/** Whether Stripe's livemode flag on an object is the mode a key works in. Anything but a boolean never matches. */
export function livemodeMatches(livemode: unknown, key: string): boolean {
  const mode = secretKeyMode(key);
  return mode !== null && livemode === (mode === 'live');
}

export async function readConnectAccount(key: string, id: string): Promise<Stripe.V2.Core.Account> {
  const account = await connectStripe(key).v2.core.accounts.retrieve(id, {
    include: ['configuration.merchant', 'requirements'],
  }, { apiVersion: STRIPE_CONNECT_API_VERSION });
  if (account.id !== id || !livemodeMatches(account.livemode, key)) throw new Error('Stripe returned the wrong connected account.');
  return account;
}

export async function refreshConnectStatus(db: D1Database, key: string, id: string) {
  let cardStatus: string | null;
  let requirementsDue: boolean;
  if (key === BROKER_TRANSPORT) {
    const res = await callStripeBroker({ op: 'status' });
    if (!res.ok) throw new Error('Stripe broker status unavailable');
    const state = await res.json() as { account: string; cardStatus: string | null; requirementsDue: boolean };
    if (state.account !== id) throw new Error('Stripe broker returned the wrong account');
    ({ cardStatus, requirementsDue } = state);
  } else {
    const account = await readConnectAccount(key, id);
    cardStatus = account.configuration?.merchant?.capabilities?.card_payments?.status ?? null;
    const deadline = account.requirements?.summary?.minimum_deadline?.status;
    requirementsDue = deadline === 'currently_due' || deadline === 'past_due';
  }
  await db.prepare('UPDATE stripe_connect_seller SET card_status = ? WHERE account_id = ?').bind(cardStatus, id).run();
  return { cardStatus, requirementsDue };
}

export async function getOrCreateConnectSeller(
  db: D1Database,
  seller: { adminId: number; email: string; name: string },
): Promise<ConnectSeller> {
  const config = connectConfig();
  if (!config?.secretKey || seller.email !== config.email || !/^[a-z]{2}$/.test(config.country)) {
    throw new Error('Stripe onboarding is unavailable for this admin.');
  }
  const website = new URL(config.website);
  if (website.protocol !== 'https:') throw new Error('An HTTPS seller website is required.');

  const row = await reserveConnectSeller(db, { ...seller, country: config.country, website: website.href, mode: config.mode });
  if (config.relay) {
    const res = await callStripeBroker({ op: 'onboard', email: seller.email, name: row.display_name });
    if (!res.ok) throw new Error('Stripe broker onboarding unavailable');
    const created = await res.json() as { account?: string; provisionKey?: string };
    if (!/^acct_[A-Za-z0-9]+$/.test(created.account ?? '') || !created.provisionKey) throw new Error('Stripe broker returned an invalid account');
    await assignConnectAccount(db, row, created.account!, created.provisionKey);
    return { ...row, account_id: created.account!, provision_key: created.provisionKey };
  }
  if (row.account_id) return row;
  const accountId = await createConnectAccount(config.secretKey, row);
  await assignConnectAccount(db, row, accountId);
  return { ...row, account_id: accountId };
}

export async function createConnectAccount(key: string, row: Pick<ConnectSeller, 'contact_email' | 'display_name' | 'country' | 'website' | 'provision_key'>) {
  const account = await connectStripe(key).v2.core.accounts.create({
    dashboard: 'full',
    contact_email: row.contact_email,
    display_name: row.display_name,
    identity: { country: row.country },
    configuration: { customer: {}, merchant: { capabilities: { card_payments: { requested: true } } } },
    defaults: {
      responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
      profile: { business_url: row.website },
    },
  }, { apiVersion: STRIPE_CONNECT_API_VERSION, idempotencyKey: row.provision_key });

  if (!/^acct_[A-Za-z0-9]+$/.test(account.id) || !livemodeMatches(account.livemode, key)) {
    throw new Error(`Stripe did not return a ${secretKeyMode(key)} account.`);
  }
  return account.id;
}

export async function stripeOnboardingLink(key: string, account: string, origin: string): Promise<string> {
  if (key === BROKER_TRANSPORT) {
    const res = await callStripeBroker({ op: 'link' });
    if (!res.ok) throw new Error('Stripe broker link unavailable');
    const { url } = await res.json() as { url: string };
    if (new URL(url).origin !== 'https://connect.stripe.com') throw new Error('Unexpected Stripe onboarding link.');
    return url;
  }
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.hostname === 'localhost' || base.hostname.endsWith('.localhost')) {
    throw new Error('Stripe onboarding needs the site’s HTTPS address.');
  }
  const link = await connectStripe(key).v2.core.accountLinks.create({
    account,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        return_url: new URL('/admin/settings#stripe-connect', base).href,
        refresh_url: new URL('/api/admin/stripe-connect/refresh', base).href,
      },
    },
  }, { apiVersion: STRIPE_CONNECT_API_VERSION, idempotencyKey: crypto.randomUUID() });
  const url = new URL(link.url);
  if (url.origin !== 'https://connect.stripe.com' || link.account !== account || !livemodeMatches(link.livemode, key)) {
    throw new Error('Unexpected Stripe onboarding link.');
  }
  return url.href;
}

/**
 * - restart: the stored account is a sandbox one and this Worker is live. The seller sets up with Stripe again, which
 *   starts a new live account (lib/stripe-connect-store.ts reserveConnectSeller).
 * - live_account: the stored account is live and this Worker is test (a client site sent back to preview, say). It is
 *   never dropped from here; publiSH decides.
 */
export type ConnectStatus = 'start' | 'unavailable' | 'pending' | 'ready' | 'requirements_due' | 'restart' | 'live_account';

export async function stripeConnectStatus(): Promise<ConnectStatus | null> {
  const config = connectConfig();
  // Moving back to preview may remove every Connect binding. The database still identifies the protected
  // live account. Keep its help message without enabling setup or calling Stripe on an unconfigured site.
  if (!config) {
    if (workerStripeMode() !== 'test') return null;
    const seller = await connectSellerRow().catch(() => null);
    return storedSellerMode(seller) === 'live' ? 'live_account' : null;
  }
  try {
    const db = connectDatabase();
    const seller = await connectSellerRow(db);
    // A preview often still holds its live bindings, which connectConfig has correctly discarded.
    if (config.mode === 'test' && storedSellerMode(seller) === 'live') return 'live_account';
    if (!config.secretKey || !connectPaymentsConfigured(config)) return 'unavailable';
    if (config.relay && !await stripeBrokerReady()) return 'unavailable';
    if (seller && storedSellerMode(seller) !== config.mode) {
      return seller.account_id ? 'restart' : 'start';
    }
    if (!seller?.account_id) return 'start';
    const { cardStatus, requirementsDue } = await refreshConnectStatus(db, config.secretKey, seller.account_id);
    if (cardStatus !== 'active') return 'pending';
    if (config.relay && !await stripeBrokerReady(seller.account_id)) return 'unavailable';
    return requirementsDue ? 'requirements_due' : 'ready';
  } catch {
    return 'unavailable';
  }
}

export function stripeConnectProblem(status: ConnectStatus | null): string | null {
  if (status === 'unavailable') return 'Stripe Connect could not be verified. Ask publiSH to check the connection.';
  if (status === 'restart') return 'The saved Stripe account is a test account. Set up with Stripe again to take real payments.';
  if (status === 'live_account') return 'This shop’s Stripe account takes real payments, so this test site can’t use it. Ask publiSH.';
  if (status === 'start' || status === 'pending') return 'Continue Stripe setup until Stripe enables card payments.';
  return null;
}
