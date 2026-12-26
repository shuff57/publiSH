import { readCapped } from './body-size';
import { usableMaster } from './handoff-secret';
import { siteContactScope } from './publish-login-sites';
import { resolveSiteKey } from './sites';
import { brokerSigningKey, BROKER_HEADER, siteBrokerSecret } from './stripe-broker-client';
import { brokerOrigin, brokerSite, probeConnectInbox, stripeDestinationsReady, type BrokerEnv, type BrokerSite } from './stripe-broker-registry';
import { cents, stripeShopOperation } from './stripe-broker-policy';
import { brokerFeeRefundDue, prepareBrokerSale } from './stripe-broker-sales';
import { createConnectAccount, readConnectAccount, stripeOnboardingLink } from './stripe-connect';
import { secretKeyMode } from './stripe-mode';
import { STRIPE_SHOP_API_VERSION } from './stripe-sdk';
import { verifyWebhookSignature } from './stripe';

const errors = (status: number) => Response.json({ error: { code: `broker_${status}` } }, { status });

async function canStart(db: D1Database, merchant: BrokerSite) {
  if (merchant.fixed_live === 1) return true;
  const board = await db.prepare('SELECT status FROM hosted_sites WHERE site_key = ?').bind(merchant.site_key).first<{ status: string }>();
  return board?.status === 'customer';
}

async function reserveAccount(db: D1Database, key: string, merchant: BrokerSite, name: string) {
  if (merchant.account_id) return merchant;
  if (!merchant.provision_key) {
    await db.prepare('UPDATE stripe_broker_sites SET provision_key = ?, seller_name = ? WHERE site_key = ? AND provision_key IS NULL')
      .bind(crypto.randomUUID(), name, merchant.site_key).run();
  }
  const row = await brokerSite(db, merchant.site_key);
  if (!row?.provision_key || !row.seller_name) throw new Error('Could not reserve live Stripe account');
  if (row.account_id) return row;
  const account = await createConnectAccount(key, {
    contact_email: row.seller_email, display_name: row.seller_name, country: row.seller_country,
    website: row.seller_website, provision_key: row.provision_key,
  });
  const saved = await db.prepare('UPDATE stripe_broker_sites SET account_id = ? WHERE site_key = ? AND provision_key = ? AND (account_id IS NULL OR account_id = ?)')
    .bind(account, row.site_key, row.provision_key, account).run();
  if (saved.meta.changes !== 1) throw new Error('Could not assign live Stripe account');
  return { ...row, account_id: account };
}

const STRIPE_TIMEOUT_MS = 5000;

function stripeFetch(key: string, account: string | null, url: string | URL, form?: URLSearchParams, identity?: string) {
  return fetch(url, {
    method: form ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${key}`, 'Stripe-Version': STRIPE_SHOP_API_VERSION,
      ...(account ? { 'Stripe-Account': account } : {}),
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': identity! } : {}),
    },
    body: form, redirect: 'manual', signal: AbortSignal.timeout(STRIPE_TIMEOUT_MS),
  });
}

async function feeAllowed(env: BrokerEnv, merchant: BrokerSite, key: string, feeId: string, form: URLSearchParams | undefined, identity?: string) {
  const res = await stripeFetch(key, null, `https://api.stripe.com/v1/application_fees/${feeId}`);
  if (!res.ok) return false;
  const fee = await res.json() as { account?: string; charge?: string; amount_refunded?: number };
  if (fee.account !== merchant.account_id || !fee.charge || !/^ch_[A-Za-z0-9]+$/.test(fee.charge)) return false;
  if (!form) return true;
  const amount = cents(form.get('amount'));
  const before = fee.amount_refunded ?? 0;
  // Different caller keys cannot race two fee refunds from the same Stripe balance.
  if (!amount || identity !== `shop-fee-${feeId}-from-${before}`) return false;
  const chargeRes = await stripeFetch(key, merchant.account_id, `https://api.stripe.com/v1/charges/${fee.charge}`);
  if (!chargeRes.ok) return false;
  const charge = await chargeRes.json() as { payment_intent?: string; amount_refunded?: number };
  if (!charge.payment_intent) return false;
  return before + amount <= await brokerFeeRefundDue(env.DB, merchant.site_key, charge.payment_intent, Number(charge.amount_refunded ?? 0));
}

type Input = {
  site?: string; op?: string; name?: string; email?: string; method?: string;
  path?: string; form?: string; idempotency?: string;
};

async function requestHash(raw: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface JournalEntry { digest: string; created_at: number; last_send_at: number; response: string | null }
const REFUND_REQUEST_TAG = 'publish_broker_request';
const MUTATION_RETRY_MS = 20 * 3600_000;
const REFUND_LEASE_MS = 60_000;

async function recoverRefund(key: string, account: string | null, listUrl: URL, requestKey: string, amount: number) {
  listUrl.searchParams.set('limit', '100');
  const res = await stripeFetch(key, account, listUrl);
  if (!res.ok) return null;
  const result = await res.json() as { data?: { id: string; status: string; amount: number; metadata?: Record<string, string> }[]; has_more?: boolean };
  const matches = result.data?.filter((r) => r.metadata?.[REFUND_REQUEST_TAG] === requestKey) ?? [];
  if (matches.length === 1 && matches[0].amount === amount) {
    const { id, status, amount } = matches[0];
    return { response: JSON.stringify({ id, status, amount }) };
  }
  return matches.length === 0 && Array.isArray(result.data) && result.has_more === false ? { response: null } : null;
}

function journalResponse(encoded: string) {
  return new Response(encoded, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

async function allowedStripeCall(env: BrokerEnv, merchant: BrokerSite, key: string, input: Input, raw: string) {
  const operation = stripeShopOperation(input.method, input.path, input.form);
  if (!operation || !merchant.account_id) return errors(403);
  const { url, form, fee, isIntent, endpoint } = operation;
  const mutation = input.method === 'POST';
  const referenced = endpoint.startsWith('/payment_intents/') ? endpoint.split('/')[2] :
    endpoint === '/refunds' ? form.get('payment_intent') ?? url.searchParams.get('payment_intent') : null;
  if (referenced) {
    const sale = await env.DB.prepare('SELECT charge FROM stripe_broker_sales WHERE site_key = ? AND payment_intent = ?')
      .bind(merchant.site_key, referenced).first<{ charge: number }>();
    if (!sale) return errors(403);
    if (mutation && endpoint === '/refunds' && Number(form.get('amount')) > sale.charge) return errors(422);
  }
  const identity = input.idempotency;
  let requestKey: string | undefined;
  let stripeIdentity: string | undefined;
  let quotedFee: number | null = null;
  let lease: string | null = null;
  try {
    if (mutation) {
      if (typeof identity !== 'string' || !/^[A-Za-z0-9_.:-]{1,180}$/.test(identity)) return errors(400);
      requestKey = await requestHash(`${merchant.site_key}|${identity}`);
      const digest = await requestHash(raw);
      const journal = () => env.DB.prepare('SELECT digest, created_at, last_send_at, response FROM stripe_broker_requests WHERE site_key = ? AND request_key = ?')
        .bind(merchant.site_key, requestKey).first<JournalEntry>();
      let row = await journal();
      if (row && row.digest !== digest) return errors(409);

      const now = Date.now();
      if (isIntent && (!await canStart(env.DB, merchant) || (row && now - row.created_at > 35 * 60_000) ||
        !await stripeDestinationsReady(env, true) || !await probeConnectInbox(env, merchant))) return errors(503);
      if (row?.response) return journalResponse(row.response);

      const refund = endpoint === '/refunds' || Boolean(fee);
      if (row && refund) {
        const token = crypto.randomUUID();
        const started = Date.now();
        const locked = await env.DB.prepare(`UPDATE stripe_broker_requests SET lease_token = ?, lease_until = ?
          WHERE site_key = ? AND request_key = ? AND digest = ? AND response IS NULL AND lease_until <= ?
          RETURNING digest, created_at, last_send_at, response`)
          .bind(token, started + REFUND_LEASE_MS, merchant.site_key, requestKey, digest, started).first<JournalEntry>();
        if (!locked) return errors(409);
        lease = token;
        row = locked;
      }
      const older = row && Date.now() - row.created_at >= MUTATION_RETRY_MS;
      if (row && refund && (older || fee)) {
        if (fee && !await feeAllowed(env, merchant, key, fee[1], undefined)) return errors(403);
        const list = new URL(url);
        if (!fee) list.searchParams.set('payment_intent', form.get('payment_intent')!);
        const recovered = await recoverRefund(key, fee ? null : merchant.account_id, list, requestKey, Number(form.get('amount')));
        if (!recovered) return errors(409);
        if (recovered.response) {
          await env.DB.prepare('UPDATE stripe_broker_requests SET response = ? WHERE site_key = ? AND request_key = ? AND lease_token = ?')
            .bind(recovered.response, merchant.site_key, requestKey, lease).run();
          return journalResponse(recovered.response);
        }
        // An aborted fetch can still reach Stripe. An empty list cannot clear an ambiguous submission.
        if (older && row.last_send_at !== 0) return errors(409);
      } else if (older) {
        // An old cancellation can always be checked and repeated against the same PaymentIntent.
        if (!endpoint.endsWith('/cancel')) return errors(409);
        const state = await stripeFetch(key, merchant.account_id, url.href.slice(0, -'/cancel'.length));
        if (!state.ok) return errors(503);
        const intent = await state.json() as { id: string; status: string };
        if (intent.status === 'canceled') {
          const receipt = JSON.stringify({ id: intent.id });
          await env.DB.batch([
            env.DB.prepare('UPDATE stripe_broker_sales SET cancelled = 1 WHERE site_key = ? AND payment_intent = ?').bind(merchant.site_key, intent.id),
            env.DB.prepare('UPDATE stripe_broker_requests SET response = ? WHERE site_key = ? AND request_key = ?').bind(receipt, merchant.site_key, requestKey),
          ]);
          return journalResponse(receipt);
        }
      }

      if (fee && !await feeAllowed(env, merchant, key, fee[1], form, identity)) return errors(403);
      const price = isIntent ? prepareBrokerSale(merchant, form) : null;
      if (isIntent) {
        if (!price) return errors(422);
        const account = await readConnectAccount(key, merchant.account_id);
        if (account.configuration?.merchant?.capabilities?.card_payments?.status !== 'active') return errors(503);
      }

      // Record an attempt only when a validated request is ready to send. At expiry a compare-and-swap
      // lets concurrent retries share the same renewed Stripe request identity.
      if (!row) {
        const token = refund ? crypto.randomUUID() : null;
        const started = Date.now();
        const inserted = await env.DB.prepare(`INSERT INTO stripe_broker_requests (site_key, request_key, digest, created_at, lease_token, lease_until)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
          .bind(merchant.site_key, requestKey, digest, started, token, token ? started + REFUND_LEASE_MS : 0).run();
        if (token) {
          if (inserted.meta.changes !== 1) return errors(409);
          lease = token;
        }
      } else if (older) {
        const renewed = Date.now();
        const updated = await env.DB.prepare(`UPDATE stripe_broker_requests SET created_at = ? WHERE site_key = ? AND request_key = ?
          AND created_at = ? AND response IS NULL AND (? IS NULL OR (lease_token = ? AND lease_until > ? AND last_send_at = 0))`)
          .bind(renewed, merchant.site_key, requestKey, row.created_at, lease, lease, renewed + STRIPE_TIMEOUT_MS).run();
        if (lease && updated.meta.changes !== 1) return errors(409);
      }
      const current = await journal();
      if (!current || current.digest !== digest || now - current.created_at >= MUTATION_RETRY_MS) return errors(409);
      if (current.response) return journalResponse(current.response);
      stripeIdentity = `publish-${requestKey}-${current.created_at}`;
      if (price) quotedFee = await price(env.DB, requestKey);
      if (refund) {
        form.set(`metadata[${REFUND_REQUEST_TAG}]`, requestKey);
        const sending = Date.now();
        const marked = await env.DB.prepare(`UPDATE stripe_broker_requests SET last_send_at = ?
          WHERE site_key = ? AND request_key = ? AND lease_token = ? AND lease_until > ?
            AND created_at = ? AND created_at > ? AND response IS NULL RETURNING lease_until`)
          .bind(sending, merchant.site_key, requestKey, lease, sending + STRIPE_TIMEOUT_MS, current.created_at, sending - MUTATION_RETRY_MS)
          .first<{ lease_until: number }>();
        if (!marked || Date.now() + STRIPE_TIMEOUT_MS >= marked.lease_until || Date.now() - current.created_at >= MUTATION_RETRY_MS) return errors(409);
      }
    } else if (fee && !await feeAllowed(env, merchant, key, fee[1], undefined)) {
      return errors(403);
    }
    const res = await stripeFetch(key, fee ? null : merchant.account_id, url, mutation ? form : undefined, stripeIdentity);
    if (!res.ok) return errors(res.status);
    const result = await res.json() as Record<string, unknown>;
    if (isIntent) {
      if (typeof result.id !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(result.id) || result.livemode !== true) return errors(502);
      await env.DB.prepare('UPDATE stripe_broker_sales SET payment_intent = ? WHERE id = ?').bind(result.id, requestKey).run();
      result.publish_fee = quotedFee;
    } else if (endpoint.endsWith('/cancel')) {
      await env.DB.prepare('UPDATE stripe_broker_sales SET cancelled = 1 WHERE site_key = ? AND payment_intent = ?')
        .bind(merchant.site_key, result.id).run();
    }
    // Preserve the fields callers actually consume, rather than storing full Stripe responses in the central journal.
    const fields = isIntent ? ['id', 'client_secret', 'amount', 'currency', 'status', 'metadata', 'publish_fee'] :
      endpoint === '/tax/calculations' ? ['id', 'tax_amount_exclusive', 'shipping_cost'] :
      endpoint === '/refunds' || fee ? ['id', 'status', 'amount'] : ['id'];
    const encoded = JSON.stringify(mutation ? Object.fromEntries(fields.map((field) => [field, result[field]])) : result);
    if (mutation) {
      await env.DB.prepare(`UPDATE stripe_broker_requests SET response = ? WHERE site_key = ? AND request_key = ?
        AND (? IS NULL OR lease_token = ?)`).bind(encoded, merchant.site_key, requestKey, lease, lease).run();
    }
    return journalResponse(encoded);
  } finally {
    if (lease) {
      await env.DB.prepare(`UPDATE stripe_broker_requests SET lease_token = NULL, lease_until = 0
        WHERE site_key = ? AND request_key = ? AND lease_token = ?`)
        .bind(merchant.site_key, requestKey, lease).run().catch(() => {});
    }
  }
}

export async function serveStripeBroker(req: Request, env: BrokerEnv): Promise<Response> {
  if (req.method !== 'POST' || siteContactScope(env, process.env).active) return errors(404);
  const body = await readCapped(req, 32_000);
  if (!body.ok) return errors(413);
  const raw = body.text;
  let input: Input;
  try { input = JSON.parse(raw); } catch { return errors(400); }
  if (typeof input?.site !== 'string' || resolveSiteKey(input.site) !== input.site || !usableMaster(env.STRIPE_CONNECT_BROKER_MASTER)) return errors(403);
  const key = env.STRIPE_CONNECT_PLATFORM_KEY;
  if (!key?.startsWith('rk_live_') || secretKeyMode(key) !== 'live') return errors(503);
  try {
    const siteSecret = await siteBrokerSecret(env.STRIPE_CONNECT_BROKER_MASTER, input.site);
    const sig = req.headers.get(BROKER_HEADER) ?? '';
    if (!(await verifyWebhookSignature(raw, sig, await brokerSigningKey(siteSecret), 60)).valid) return errors(403);
    const merchant = await brokerSite(env.DB, input.site);
    if (!merchant) return errors(403);
    if (input.op === 'ready' || input.op === 'checkout_ready') {
      const ready = await canStart(env.DB, merchant) && await stripeDestinationsReady(env, input.op === 'checkout_ready') &&
        await probeConnectInbox(env, merchant, input.op === 'ready');
      return ready ? Response.json({ ready, account: merchant.account_id }) : errors(503);
    }
    if (input.op === 'onboard') {
      if (input.email !== merchant.seller_email || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120 ||
        !await canStart(env.DB, merchant) || !await stripeDestinationsReady(env, false) || !await probeConnectInbox(env, merchant, true)) return errors(403);
      const row = await reserveAccount(env.DB, key, merchant, input.name.trim());
      return Response.json({ account: row.account_id, provisionKey: row.provision_key });
    }
    if (input.op === 'link') {
      const origin = await brokerOrigin(env.DB, merchant.site_key);
      if (!origin || !merchant.account_id || !await canStart(env.DB, merchant)) return errors(403);
      return Response.json({ url: await stripeOnboardingLink(key, merchant.account_id, origin) });
    }
    if (input.op === 'status' && merchant.account_id) {
      const account = await readConnectAccount(key, merchant.account_id);
      const due = account.requirements?.summary?.minimum_deadline?.status;
      return Response.json({ account: account.id, cardStatus: account.configuration?.merchant?.capabilities?.card_payments?.status ?? null,
        requirementsDue: due === 'currently_due' || due === 'past_due' });
    }
    if (input.op === 'stripe') return await allowedStripeCall(env, merchant, key, input, raw);
    return errors(400);
  } catch (error) {
    console.error('[stripe-broker] operation failed', error instanceof Error ? error.name : 'error');
    return errors(503);
  }
}

/** Recover expired checkouts even if the shop never received or saved the intent ID. */
export async function sweepBrokerCheckouts(env: BrokerEnv) {
  const key = env.STRIPE_CONNECT_PLATFORM_KEY;
  if (!key?.startsWith('rk_live_') || siteContactScope(env, process.env).active) return;
  const now = Date.now();
  await env.DB.prepare(`UPDATE stripe_broker_requests SET response = NULL
    WHERE response IS NOT NULL AND created_at < ? AND request_key IN (SELECT id FROM stripe_broker_sales)`)
    .bind(now - 35 * 60_000).run();
  const { results } = await env.DB.prepare(`SELECT sale.id, sale.site_key, sale.payment_intent, shop.account_id
    FROM stripe_broker_sales sale JOIN stripe_broker_sites shop ON shop.site_key = sale.site_key
    WHERE sale.expires_checkout = 1 AND sale.cancelled = 0 AND sale.paid = 0
      AND sale.payment_intent IS NOT NULL AND sale.expires_at <= ? ORDER BY sale.expires_at LIMIT 12`)
    .bind(now).all<{ id: string; site_key: string; payment_intent: string; account_id: string }>();
  for (const sale of results) {
    try {
      const url = `https://api.stripe.com/v1/payment_intents/${sale.payment_intent}`;
      const res = await stripeFetch(key, sale.account_id, url);
      if (!res.ok) continue;
      const intent = await res.json() as { status: string };
      if (intent.status === 'succeeded') {
        await env.DB.prepare('UPDATE stripe_broker_sales SET paid = 1 WHERE id = ?').bind(sale.id).run();
      } else if (intent.status === 'canceled') {
        await env.DB.prepare('UPDATE stripe_broker_sales SET cancelled = 1 WHERE id = ?').bind(sale.id).run();
      } else if (['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)) {
        const identity = `publish-${await requestHash(`${sale.site_key}|cancel-${sale.payment_intent}`)}`;
        const cancelled = await stripeFetch(key, sale.account_id, `${url}/cancel`, new URLSearchParams(), identity);
        if (cancelled.ok) await env.DB.prepare('UPDATE stripe_broker_sales SET cancelled = 1 WHERE id = ?').bind(sale.id).run();
      }
    } catch {
      console.error('[stripe-broker] stale checkout still due', sale.id);
    } finally {
      // Give other sales their turn while Stripe settles a payment that is processing.
      await env.DB.prepare('UPDATE stripe_broker_sales SET expires_at = ? WHERE id = ?')
        .bind(now + 10 * 60_000, sale.id).run();
    }
  }
}
