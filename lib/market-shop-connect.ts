import { MARKET_SHOP, STRIPE_ONBOARDING_ORIGINS, marketShopEnabled } from './market-shop-pilot';
import { ownedMarketShop, type MarketShop, type ShopCardPaymentStatus } from './market-shop';

const API = 'https://api.stripe.com/v2/core';
export const stripeShopAccountValid = (id: string) => /^acct_[A-Za-z0-9]+$/.test(id);

export function marketShopStripeKey(env = process.env) {
  const key = env.PUBLISH_MARKET_SHOP_STRIPE_KEY ?? '';
  return marketShopEnabled(env) && /^(sk|rk|rkcs)_test_[A-Za-z0-9_]+$/.test(key) ? key : null;
}

export function marketShopConnectKey(env = process.env) {
  return env.PUBLISH_MARKET_SHOP_STANDALONE_TEST === '1' ? null : marketShopStripeKey(env);
}

type StripeAccount = {
  id: string; livemode: boolean; closed?: boolean;
  configuration?: { merchant?: { capabilities?: { card_payments?: { status?: string } } } };
};

async function stripeConnectRequest<T>(key: string, path: string, body?: object, idempotency?: string): Promise<T> {
  const response = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      'Stripe-Version': '2026-11-18.endive',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(idempotency ? { 'Idempotency-Key': idempotency } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: { code?: string; type?: string } } | null;
    const code = error?.error?.code ?? error?.error?.type ?? '';
    throw new Error(`Stripe Connect returned ${response.status}${/^[a-z_]+$/.test(code) ? ' ' + code : ''}`);
  }
  return await response.json() as T;
}

export async function createShopOnboarding(db: D1Database, shop: MarketShop, email: string, origin: string, key: string) {
  const base = new URL(origin);
  if (base.protocol !== 'https:') throw new Error('Stripe setup requires HTTPS');
  let account = shop.stripe_account;
  if (!account) {
    const created = await stripeConnectRequest<StripeAccount>(key, '/accounts', {
      contact_email: email,
      dashboard: 'full',
      identity: { country: 'us' },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      defaults: {
        responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
        profile: { business_url: new URL(`${MARKET_SHOP}/${shop.slug}`, base).href },
      },
      metadata: { market_shop: shop.slug },
    }, `makers-shop:${shop.slug}:account`);
    if (created.livemode !== false || !stripeShopAccountValid(created.id)) throw new Error('Unexpected Stripe test account');
    const saved = await db.prepare(
      "UPDATE market_shops SET stripe_account = ?, stripe_card_status = 'restricted' WHERE slug = ? AND email = ? AND stripe_account IS NULL RETURNING stripe_account"
    ).bind(created.id, shop.slug, email).first<{ stripe_account: string }>();
    account = saved?.stripe_account ?? (await ownedMarketShop(db, email))?.stripe_account ?? null;
  }
  if (!account || !stripeShopAccountValid(account)) throw new Error('Invalid shop Stripe account');
  const link = await stripeConnectRequest<{ account: string; livemode: boolean; url: string }>(key, '/account_links', {
    account,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        return_url: new URL(MARKET_SHOP + '?stripe=return', base).href,
        refresh_url: new URL(MARKET_SHOP + '?stripe=expired', base).href,
      },
    },
  });
  const url = new URL(link.url);
  if (link.livemode !== false || link.account !== account || url.protocol !== 'https:' ||
    !STRIPE_ONBOARDING_ORIGINS.includes(url.origin) || url.username || url.password) {
    throw new Error('Unexpected Stripe onboarding link');
  }
  return url.href;
}

export async function refreshShopCardStatus(db: D1Database, shop: MarketShop, key: string): Promise<ShopCardPaymentStatus> {
  const id = shop.stripe_account;
  if (!id || !stripeShopAccountValid(id)) throw new Error('Invalid shop Stripe account');
  const account = await stripeConnectRequest<StripeAccount>(key, `/accounts/${id}?include=configuration.merchant`);
  if (account.livemode !== false || account.id !== id) throw new Error('Unexpected Stripe test account');
  const status = account.closed ? null : account.configuration?.merchant?.capabilities?.card_payments?.status;
  const current = status === 'active' || status === 'pending' ? status : 'restricted';
  if (current !== shop.stripe_card_status) {
    await db.prepare('UPDATE market_shops SET stripe_card_status = ? WHERE slug = ? AND stripe_account = ?')
      .bind(current, shop.slug, id).run();
  }
  return current;
}
