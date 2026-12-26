import { connectCheckoutAccount, connectConfig, connectPaymentsConfigured, refreshConnectStatus } from './stripe-connect';
import { connectDatabase, connectSeller, type ConnectSeller } from './stripe-connect-store';
import { STRIPE_SHOP_API_VERSION } from './stripe-sdk';
import { secretKeyMode, stripeEnv, UNKNOWN_SHOP_STAGE } from './stripe-mode';
import { BROKER_TRANSPORT, callStripeBroker } from './stripe-broker-client';

const STRIPE_API = 'https://api.stripe.com/v1';

export function getStripeEnv(env = stripeEnv()) {
  const connect = connectConfig(env);
  if (connect) return {
    secretKey: connect.secretKey, publishableKey: connect.publishableKey, webhookSecret: connect.webhookSecret,
    connectConfigured: true,
  };
  if (env.SHOP_ENV === UNKNOWN_SHOP_STAGE) {
    return { secretKey: null, publishableKey: null, webhookSecret: null, connectConfigured: false };
  }
  return {
    secretKey: env.SHOP_ENV === 'production' || secretKeyMode(env.STRIPE_SECRET_KEY) === 'live' ? null : env.STRIPE_SECRET_KEY ?? null,
    // A runtime var per Worker (deploy scripts pass it), so one build can serve every site.
    publishableKey: env.STRIPE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || null,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? null,
    connectConfigured: false,
  };
}

export function hasStripeKeys(): boolean {
  const { secretKey, publishableKey } = getStripeEnv();
  return Boolean(secretKey && publishableKey);
}

/** Check before reserving a sale or cancelling what it would replace. Only standalone development can skip Stripe. */
export async function canStartShopPayment(): Promise<boolean> {
  const config = connectConfig();
  if (config) return Boolean(await connectCheckoutAccount(config));
  return hasStripeKeys() || process.env.NODE_ENV !== 'production';
}

async function connectedSeller(secretKey: string, forNewPayment = false): Promise<ConnectSeller | null> {
  const config = connectConfig();
  if (!config) return null;
  if (config.secretKey !== secretKey) throw new Error('Stripe Connect is not configured for this key.');
  if (forNewPayment && !connectPaymentsConfigured(config)) throw new Error('Stripe Connect payments are not configured.');
  const seller = await connectSeller();
  if (!seller?.account_id) throw new Error('Stripe Connect onboarding has not assigned this shop an account.');
  return seller;
}

export async function stripeBrowserKeys() {
  const config = connectConfig();
  if (!config) {
    const { publishableKey, secretKey } = getStripeEnv();
    return { publishableKey: secretKey ? publishableKey : null, connectedAccount: null };
  }
  const account = await connectCheckoutAccount(config);
  return { publishableKey: account ? config.publishableKey : null, connectedAccount: account };
}

/** All shop operations, including explicit-key calls from cron, use the same server-owned seller. */
export async function stripeShopHeaders(secretKey: string, seller?: ConnectSeller | null): Promise<Record<string, string>> {
  if (secretKey === BROKER_TRANSPORT) return { 'x-publish-stripe-transport': BROKER_TRANSPORT };
  const account = (seller === undefined ? await connectedSeller(secretKey) : seller)?.account_id;
  return {
    Authorization: `Bearer ${secretKey}`,
    'Stripe-Version': STRIPE_SHOP_API_VERSION,
    ...(account ? { 'Stripe-Account': account } : {}),
  };
}

/** Retry transport failures with the same request identity. A mutation must have an idempotency key. */
export async function fetchStripeShop(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  if (headers.get('x-publish-stripe-transport') === BROKER_TRANSPORT) {
    const endpoint = new URL(url);
    if (endpoint.origin !== 'https://api.stripe.com' || !endpoint.pathname.startsWith('/v1/')) throw new Error('Invalid broker operation');
    return callStripeBroker({
      op: 'stripe', method: init.method ?? 'GET', path: endpoint.pathname.slice(3) + endpoint.search,
      form: typeof init.body === 'string' ? init.body : undefined,
      idempotency: headers.get('Idempotency-Key') ?? undefined,
    });
  }
  if (!headers.has('Stripe-Account') || (init.method && init.method !== 'GET' && !headers.has('Idempotency-Key'))) {
    return fetch(url, init);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS) });
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 200 * 2 ** attempt));
    }
  }
}

async function stripeShopError(res: Response): Promise<Error> {
  if (!connectConfig()) return new Error(`Stripe ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const body = await res.json().catch(() => null) as { error?: { code?: string; type?: string } } | null;
  return new Error(`Stripe shop request failed (${res.status}, ${body?.error?.code ?? body?.error?.type ?? 'unknown'})`);
}

export interface PaymentIntent {
  id: string;
  client_secret: string;
  amount: number;
  currency: string;
  status: string;
  metadata: Record<string, string>;
  publish_fee?: number;
}

function toFormBody(params: Record<string, string | number | Record<string, string>>): string {
  const body: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'object') {
      for (const [mk, mv] of Object.entries(v)) {
        body.push(`${encodeURIComponent(`${k}[${mk}]`)}=${encodeURIComponent(String(mv))}`);
      }
    } else {
      body.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return body.join('&');
}

export async function createPaymentIntent(params: {
  amountCents: number;
  currency?: string;
  metadata?: Record<string, string>;
  customerEmail?: string;
  description?: string;
  idempotencyKey?: string;
  /** publiSH's share of a gift card sale (lib/shop-fee.ts), sent as the application fee on a Connect payment. Ignored without Connect. */
  applicationFeeCents?: number;
}): Promise<PaymentIntent> {
  const body = new URLSearchParams(toFormBody({
    amount: params.amountCents,
    currency: params.currency ?? 'usd',
    ...(params.metadata ? { metadata: params.metadata } : {}),
    ...(params.customerEmail ? { receipt_email: params.customerEmail } : {}),
    ...(params.description ? { description: params.description } : {}),
    'automatic_payment_methods[enabled]': 'true',
  }));
  return stripePost<PaymentIntent>('/payment_intents', body, params.idempotencyKey, params.applicationFeeCents);
}

export interface ShippingDetails {
  name: string;
  phone?: string | null;
  address: { line1: string; line2?: string | null; city: string; state: string; postal_code: string; country: string };
}

async function stripePost<T>(path: '/payment_intents', form: URLSearchParams, idempotencyKey?: string, applicationFeeCents = 0, pricing?: { basis?: number; quote?: boolean }): Promise<T> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) throw new Error('Stripe payments are not configured.');
  const seller = await connectedSeller(secretKey, true);
  if (seller?.account_id) {
    if (!idempotencyKey) throw new Error('A Connect payment needs an idempotency key.');
    if (secretKey === BROKER_TRANSPORT) {
      if (pricing?.basis !== undefined) form.set('publish_basis', String(pricing.basis));
      if (pricing?.quote) form.set('publish_kind', 'quote');
    } else {
      const { cardStatus } = await refreshConnectStatus(connectDatabase(), secretKey, seller.account_id);
      if (cardStatus !== 'active') throw new Error('The seller must complete Stripe onboarding before accepting payments.');
      const charge = Number(form.get('amount'));
      const fee = Number.isInteger(applicationFeeCents) && applicationFeeCents > 0 && Number.isFinite(charge) ? Math.min(applicationFeeCents, charge) : 0;
      form.set('application_fee_amount', String(fee));
      form.set('metadata[publish_connect_seller]', seller.provision_key);
    }
    form.delete('payment_method_types[]');
    form.set('automatic_payment_methods[enabled]', 'true');
  }
  const res = await fetchStripeShop(`${STRIPE_API}${path}`, {
    method: 'POST',
    headers: {
      ...await stripeShopHeaders(secretKey, seller),
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: form.toString(),
  });
  if (!res.ok) throw await stripeShopError(res);
  return (await res.json()) as T;
}

/**
 * 4U3D order payment. Card and Link only: Apple Pay and Google Pay come through "card", and
 * Link lets returning buyers pay with their saved card and address after a one-time code.
 * The shipping address is recorded on the payment so it shows in the Stripe dashboard.
 */
export async function createOrderPaymentIntent(params: {
  amountCents: number;
  orderId: number;
  customerId: number;
  /** Stripe's receipt address. Left out for a quote (lib/quote-pay.ts): its client secret is held by anyone with the link. */
  email?: string | null;
  description: string;
  shipping: ShippingDetails | null;
  /**
   * Unique per order (not just the order number): local, staging and production can share one
   * Stripe sandbox, and Stripe refuses a reused key with different parameters.
   */
  idempotencyKey: string;
  /** A discount code the order used, kept with the payment for the dashboard. */
  discountCode?: string | null;
  /** publiSH's share of this sale (lib/shop-fee.ts), sent as the application fee on a Connect payment. Ignored without Connect. */
  applicationFeeCents?: number;
  feeBasisCents?: number;
  quote?: boolean;
}): Promise<PaymentIntent> {
  const f = new URLSearchParams();
  f.set('amount', String(params.amountCents));
  f.set('currency', 'usd');
  f.append('payment_method_types[]', 'card');
  f.append('payment_method_types[]', 'link');
  if (params.email) f.set('receipt_email', params.email);
  f.set('description', params.description);
  f.set('metadata[orderId]', String(params.orderId));
  f.set('metadata[customerId]', String(params.customerId));
  if (params.discountCode) f.set('metadata[discountCode]', params.discountCode);
  if (params.shipping) {
    const s = params.shipping;
    f.set('shipping[name]', s.name);
    if (s.phone) f.set('shipping[phone]', s.phone);
    f.set('shipping[address][line1]', s.address.line1);
    if (s.address.line2) f.set('shipping[address][line2]', s.address.line2);
    f.set('shipping[address][city]', s.address.city);
    f.set('shipping[address][state]', s.address.state);
    f.set('shipping[address][postal_code]', s.address.postal_code);
    f.set('shipping[address][country]', s.address.country);
  }
  // One PaymentIntent per order, even if the request is retried.
  return stripePost<PaymentIntent>('/payment_intents', f, params.idempotencyKey, params.applicationFeeCents, { basis: params.feeBasisCents, quote: params.quote });
}

/** Current state of a PaymentIntent (used to confirm payment when a webhook has not arrived yet). */
export async function retrievePaymentIntent(id: string, secretKey = getStripeEnv().secretKey): Promise<PaymentIntent | null> {
  if (!secretKey) return null;
  // Same wait as a lookup (a slow Stripe throws here, as a network error does).
  const res = await fetchStripeShop(`${STRIPE_API}/payment_intents/${encodeURIComponent(id)}`, {
    headers: await stripeShopHeaders(secretKey),
    signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  return (await res.json()) as PaymentIntent;
}

/**
 * Cancels a PaymentIntent. True once Stripe says it is cancelled (by this call or before it); false when it couldn't be:
 * it went through or is going through, or Stripe didn't answer. With no key (local development) there is nothing to cancel.
 * The secret key can be passed in (the daily job has no request to read it from).
 */
/**
 * Like retrievePaymentIntent, but tells "Stripe has no such PaymentIntent" ('missing': a 404, as after the keys are rotated
 * or a site moves from test to live) apart from "Stripe couldn't be asked" (null). Never throws.
 */
/** How long a lookup or a cancel waits for Stripe before it counts as "couldn't ask" (null / false). */
export const STRIPE_CALL_TIMEOUT_MS = 5_000;

export async function lookupPaymentIntent(id: string, secretKey = getStripeEnv().secretKey): Promise<PaymentIntent | 'missing' | null> {
  if (!secretKey) return null;
  const res = await fetchStripeShop(`${STRIPE_API}/payment_intents/${encodeURIComponent(id)}`, {
    headers: await stripeShopHeaders(secretKey),
    signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS),
  }).catch(() => null);
  if (!res) return null;
  if (res.status === 404) return 'missing';
  if (!res.ok) return null;
  return ((await res.json().catch(() => null)) as PaymentIntent | null) ?? null;
}

/**
 * The Stripe account and mode a key works in, as "acct_…:live" or "acct_…:test" (GET /v1/account; the mode from the
 * key itself), or null when it can't be told (no key, a restricted key without account access, Stripe unreachable).
 * Recorded on each payment when it is made (orders, bookings, gift card purchases: stripe_account), so a PaymentIntent's
 * 404 is trusted to mean "it isn't there" only when the key asking now is that same account and mode: a key rotated to
 * another account, or switched between test and live, 404s on every older payment. Cached per key (a failure for a
 * minute); Stripe gets 5 seconds to answer. Never throws.
 */
const accountCache = new Map<string, string>();
/** A key that couldn't say, and until when it isn't asked again (a minute), so a failing key isn't asked on every request. */
const accountFailed = new Map<string, number>();
export const ACCOUNT_RETRY_MS = 60_000;
export const ACCOUNT_TIMEOUT_MS = 5_000;
export async function stripeAccount(secretKey = getStripeEnv().secretKey, now = Date.now()): Promise<string | null> {
  if (!secretKey) return null;
  try {
    const seller = await connectedSeller(secretKey);
    // The connected account's mode is the key's: connectSeller only returns an account made in this Worker's mode.
    if (seller?.account_id) return `${seller.account_id}:${(secretKey === BROKER_TRANSPORT || /_live_/.test(secretKey)) ? 'live' : 'test'}`;
  } catch {
    return null;
  }
  if (secretKey === BROKER_TRANSPORT) return null;
  const known = accountCache.get(secretKey);
  if (known) return known;
  if ((accountFailed.get(secretKey) ?? 0) > now) return null;
  let res: Response | null = null;
  let body: { id?: unknown } | null = null;
  try {
    res = await fetch(`${STRIPE_API}/account`, {
      headers: await stripeShopHeaders(secretKey, null),
      signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
    });
    body = res?.ok ? ((await res.json()) as { id?: unknown } | null) : null;
  } catch {
    body = null;
  }
  if (typeof body?.id !== 'string' || !body.id.startsWith('acct_')) {
    console.error('[stripe] the key could not read its own account; a missing payment will not be treated as gone', res?.status ?? 'no answer');
    accountFailed.set(secretKey, now + ACCOUNT_RETRY_MS);
    return null;
  }
  const account = `${body.id}:${(secretKey === BROKER_TRANSPORT || /_live_/.test(secretKey)) ? 'live' : 'test'}`;
  accountCache.set(secretKey, account);
  return account;
}

/** Whether a 404 for a payment made under `recorded` (its stripe_account) means it's gone: only under that same account and mode. */
export async function missingMeansGone(recorded: string | null | undefined, current: () => Promise<string | null>): Promise<boolean> {
  if (!recorded) return false;
  return (await current().catch(() => null)) === recorded;
}

export async function cancelPaymentIntent(id: string, secretKey = getStripeEnv().secretKey): Promise<boolean> {
  if (!secretKey) return !connectConfig() && process.env.NODE_ENV !== 'production';
  const res = await fetchStripeShop(`${STRIPE_API}/payment_intents/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    headers: {
      ...await stripeShopHeaders(secretKey),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': `cancel-${id}`,
    },
    signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS),
  }).catch(() => null);
  if (res?.ok) return true;
  // Already cancelled answers an error too: ask what it is now.
  const pi = await retrievePaymentIntent(id, secretKey).catch(() => null);
  return pi?.status === 'canceled';
}

/**
 * Refund (part of) a PaymentIntent. The idempotency key makes a double click or a retry after a
 * failed database write return the same refund instead of refunding twice.
 */
export async function createRefund(params: {
  paymentIntentId: string;
  amountCents: number;
  idempotencyKey: string;
  /** Kept on the refund so class-pass and first-order retries can find it again. */
  metadata?: Record<string, string>;
  /** Cron supplies a key from its Worker bindings. */
  secretKey?: string | null;
}): Promise<{ id: string; status: string; amount: number }> {
  const secretKey = params.secretKey || getStripeEnv().secretKey;
  if (!secretKey) throw new Error('STRIPE_SECRET_KEY not configured');
  const res = await fetchStripeShop(`${STRIPE_API}/refunds`, {
    method: 'POST',
    headers: {
      ...await stripeShopHeaders(secretKey),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': params.idempotencyKey,
    },
    body: toFormBody({
      payment_intent: params.paymentIntentId,
      amount: params.amountCents,
      ...(params.metadata ? { metadata: params.metadata } : {}),
      // Never refund_application_fee: publiSH's share comes back exactly, by lib/shop-fee-return.ts settleShare.
    }),
  });
  if (!res.ok) throw await stripeShopError(res);
  return (await res.json()) as { id: string; status: string; amount: number };
}

export interface StripeRefund {
  id: string;
  amount: number;
  status: string;
  metadata?: Record<string, string>;
}

/**
 * The refunds made on a PaymentIntent (up to 100, newest first): a retry asks this before refunding again, so a refund that
 * went through but was never recorded is found instead of repeated. 'refused': Stripe answered with a 4xx other than 409
 * or 429 (a restricted key that may not read refunds): asking again won't help. null: Stripe couldn't be asked (no
 * answer in STRIPE_CALL_TIMEOUT_MS, a 5xx, 409 or 429): asking again may.
 */
export async function listRefunds(paymentIntentId: string, secretKey = getStripeEnv().secretKey): Promise<StripeRefund[] | 'refused' | null> {
  if (!secretKey) return null;
  const res = await fetchStripeShop(`${STRIPE_API}/refunds?payment_intent=${encodeURIComponent(paymentIntentId)}&limit=100`, {
    headers: await stripeShopHeaders(secretKey),
    signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS),
  }).catch(() => null);
  if (res && res.status >= 400 && res.status < 500 && res.status !== 409 && res.status !== 429) return 'refused';
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { data?: StripeRefund[] } | null;
  return Array.isArray(body?.data) ? body.data : null;
}

// ─── Catalog sync ────────────────────────────────────────────────────────
//
// We mirror products and their current price into Stripe so the dashboard
// shows real catalog data and refunds/disputes carry product context.
// Stripe Price objects are immutable: a price change creates a new Price
// and archives the old one. Past orders keep referring to the old Price.

async function stripeRequest(
  path: string,
  method: 'GET' | 'POST' | 'DELETE',
  params?: Record<string, string | number | boolean | string[]>
): Promise<Record<string, unknown>> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) throw new Error('STRIPE_SECRET_KEY not configured');

  const init: RequestInit = {
    method,
    headers: {
      ...await stripeShopHeaders(secretKey),
      ...(method === 'POST' && connectConfig() ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
    },
  };
  if (params) {
    const body: string[] = [];
    for (const [k, v] of Object.entries(params)) {
      if (v === null || v === undefined) continue;
      if (Array.isArray(v)) {
        if (v.length === 0) {
          // Stripe's form API treats `key=` as "clear this array field."
          // Omitting it entirely would be "don't touch." Preserve the
          // caller's explicit empty-array intent.
          body.push(`${encodeURIComponent(k)}=`);
        } else {
          v.forEach((item, i) => {
            body.push(`${encodeURIComponent(`${k}[${i}]`)}=${encodeURIComponent(String(item))}`);
          });
        }
      } else {
        body.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
      }
    }
    (init.headers as Record<string, string>)['Content-Type'] =
      'application/x-www-form-urlencoded';
    init.body = body.join('&');
  }

  const res = await fetchStripeShop(`${STRIPE_API}${path}`, init);
  if (!res.ok) throw await stripeShopError(res);
  return (await res.json()) as Record<string, unknown>;
}

export interface StripeProductFields {
  name: string;
  description?: string | null;
  images?: string[];
}

// Stripe requires absolute https URLs for product images and rejects
// relative paths (the case in local dev when R2_PUBLIC_URL is unset).
// Returns an empty array (not undefined) when nothing valid remains so
// callers can pass it to Stripe and explicitly clear stale images —
// `undefined` from a caller still means "don't touch the images field."
export function toStripeImages(images: string[]): string[] {
  return images.filter((u) => /^https:\/\//i.test(u)).slice(0, 8);
}

export async function createStripeProduct(
  fields: StripeProductFields
): Promise<{ id: string }> {
  const params: Record<string, string | string[]> = { name: fields.name };
  if (fields.description) params.description = fields.description;
  if (fields.images !== undefined) {
    // Stripe's Create endpoint rejects an empty images value
    // ("parameter_invalid_empty: 'images' cannot be unset"). Only include
    // the field when we have at least one valid URL — the field is
    // implicitly absent on a brand-new product anyway. Update endpoint
    // handles empty fine (used to clear stale images).
    const images = toStripeImages(fields.images);
    if (images.length > 0) params.images = images;
  }
  const data = await stripeRequest('/products', 'POST', params);
  return { id: data.id as string };
}

export async function updateStripeProduct(
  id: string,
  fields: Partial<StripeProductFields> & { active?: boolean }
): Promise<void> {
  const params: Record<string, string | string[] | boolean> = {};
  if (fields.name !== undefined) params.name = fields.name;
  if (fields.description !== undefined) params.description = fields.description ?? '';
  if (fields.images !== undefined) {
    params.images = toStripeImages(fields.images);
  }
  if (fields.active !== undefined) params.active = fields.active;
  if (Object.keys(params).length === 0) return;
  await stripeRequest(`/products/${encodeURIComponent(id)}`, 'POST', params);
}

export async function setStripeProductActive(id: string, active: boolean): Promise<void> {
  await stripeRequest(`/products/${encodeURIComponent(id)}`, 'POST', { active });
}

export async function createStripePrice(params: {
  productId: string;
  amountCents: number;
  currency?: string;
}): Promise<{ id: string }> {
  const data = await stripeRequest('/prices', 'POST', {
    product: params.productId,
    unit_amount: params.amountCents,
    currency: params.currency ?? 'usd',
  });
  return { id: data.id as string };
}

export async function archiveStripePrice(id: string): Promise<void> {
  await stripeRequest(`/prices/${encodeURIComponent(id)}`, 'POST', { active: false });
}

export async function setStripePriceActive(id: string, active: boolean): Promise<void> {
  await stripeRequest(`/prices/${encodeURIComponent(id)}`, 'POST', { active });
}

/**
 * Verify a Stripe webhook signature.
 * Stripe-Signature header format: "t=<unix>,v1=<sig>,v1=<sig>..."
 * Signed payload: `${timestamp}.${rawBody}`
 * HMAC-SHA256 with webhook secret. Constant-time compare.
 *
 * Tolerance: reject if |now - timestamp| > toleranceSeconds (default 300).
 */
export async function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  webhookSecret: string,
  toleranceSeconds = 300
): Promise<{ valid: boolean; timestamp?: number; error?: string }> {
  if (!signatureHeader) return { valid: false, error: 'missing signature' };

  const parts = signatureHeader.split(',').reduce<Record<string, string[]>>((acc, pair) => {
    const [k, v] = pair.split('=');
    if (!k || !v) return acc;
    (acc[k] = acc[k] ?? []).push(v);
    return acc;
  }, {});

  const tsStr = parts['t']?.[0];
  const sigs = parts['v1'] ?? [];
  if (!tsStr || sigs.length === 0) {
    return { valid: false, error: 'malformed signature' };
  }

  const timestamp = parseInt(tsStr, 10);
  if (!Number.isFinite(timestamp)) {
    return { valid: false, error: 'bad timestamp' };
  }
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > toleranceSeconds) {
    return { valid: false, error: 'timestamp outside tolerance', timestamp };
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(webhookSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${timestamp}.${rawBody}`)
  );
  const expected = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  // Constant-time compare against each v1 signature
  for (const s of sigs) {
    if (constantTimeEqual(s, expected)) return { valid: true, timestamp };
  }
  return { valid: false, error: 'no matching signature', timestamp };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
