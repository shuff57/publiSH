const STRIPE_API = 'https://api.stripe.com/v1';

export interface StripeEnv {
  secretKey: string | null;
  publishableKey: string | null;
  webhookSecret: string | null;
}

export function getStripeEnv(): StripeEnv {
  const env = process.env as Record<string, string | undefined>;
  return {
    secretKey: env.STRIPE_SECRET_KEY ?? null,
    // A runtime var per Worker (deploy scripts pass it), so one build can serve every site. The
    // NEXT_PUBLIC_ name is the local-dev fallback (.env.local).
    publishableKey: env.STRIPE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || null,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? null,
  };
}

export function hasStripeKeys(): boolean {
  const { secretKey, publishableKey } = getStripeEnv();
  return Boolean(secretKey && publishableKey);
}

export interface PaymentIntent {
  id: string;
  client_secret: string;
  amount: number;
  currency: string;
  status: string;
  metadata: Record<string, string>;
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
}): Promise<PaymentIntent> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) {
    throw new Error('STRIPE_SECRET_KEY not configured');
  }

  const body = toFormBody({
    amount: params.amountCents,
    currency: params.currency ?? 'usd',
    ...(params.metadata ? { metadata: params.metadata } : {}),
    ...(params.customerEmail ? { receipt_email: params.customerEmail } : {}),
    ...(params.description ? { description: params.description } : {}),
    'automatic_payment_methods[enabled]': 'true',
  });

  const res = await fetch(`${STRIPE_API}/payment_intents`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': '2025-02-24.acacia',
    },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Stripe ${res.status}: ${text.slice(0, 500)}`);
  }

  return (await res.json()) as PaymentIntent;
}

export interface ShippingDetails {
  name: string;
  phone?: string | null;
  address: { line1: string; line2?: string | null; city: string; state: string; postal_code: string; country: string };
}

async function stripePost<T>(path: string, form: URLSearchParams, idempotencyKey?: string): Promise<T> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) throw new Error('STRIPE_SECRET_KEY not configured');
  const res = await fetch(`${STRIPE_API}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': '2025-02-24.acacia',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: form.toString(),
  });
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${(await res.text()).slice(0, 500)}`);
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
  email: string;
  description: string;
  shipping: ShippingDetails | null;
  /**
   * Unique per order (not just the order number): local, staging and production can share one
   * Stripe sandbox, and Stripe refuses a reused key with different parameters.
   */
  idempotencyKey: string;
  /** A discount code the order used, kept with the payment for the dashboard. */
  discountCode?: string | null;
}): Promise<PaymentIntent> {
  const f = new URLSearchParams();
  f.set('amount', String(params.amountCents));
  f.set('currency', 'usd');
  f.append('payment_method_types[]', 'card');
  f.append('payment_method_types[]', 'link');
  f.set('receipt_email', params.email);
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
  return stripePost<PaymentIntent>('/payment_intents', f, params.idempotencyKey);
}

/** Current state of a PaymentIntent (used to confirm payment when a webhook has not arrived yet). */
export async function retrievePaymentIntent(id: string): Promise<PaymentIntent | null> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) return null;
  const res = await fetch(`${STRIPE_API}/payment_intents/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': '2025-02-24.acacia' },
  });
  if (!res.ok) return null;
  return (await res.json()) as PaymentIntent;
}

export async function cancelPaymentIntent(id: string): Promise<void> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) return;
  await fetch(`${STRIPE_API}/payment_intents/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': '2025-02-24.acacia',
    },
  });
}

/**
 * Refund (part of) a PaymentIntent. The idempotency key makes a double click or a retry after a
 * failed database write return the same refund instead of refunding twice.
 */
export async function createRefund(params: {
  paymentIntentId: string;
  amountCents: number;
  idempotencyKey: string;
}): Promise<{ id: string; status: string; amount: number }> {
  const { secretKey } = getStripeEnv();
  if (!secretKey) throw new Error('STRIPE_SECRET_KEY not configured');
  const res = await fetch(`${STRIPE_API}/refunds`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': '2025-02-24.acacia',
      'Idempotency-Key': params.idempotencyKey,
    },
    body: toFormBody({ payment_intent: params.paymentIntentId, amount: params.amountCents }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Stripe ${res.status}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as { id: string; status: string; amount: number };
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
      'Authorization': `Bearer ${secretKey}`,
      'Stripe-Version': '2025-02-24.acacia',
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

  const res = await fetch(`${STRIPE_API}${path}`, init);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Stripe ${res.status} ${path}: ${text.slice(0, 500)}`);
  }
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
