import { siteContactScope } from './publish-login-sites';
import { verifyWebhookSignature } from './stripe';
import { parseStripeWebhook, routedConnectAccount } from './stripe-connect-events';
import { deliverBrokerEvent, invalidateStripeWebhookProof, PLATFORM_STRIPE_WEBHOOK, recordStripeWebhookProof, SNAPSHOT_PROOF_EVENT, type BrokerEnv } from './stripe-broker-registry';
import { recordBrokerSaleEvent } from './stripe-broker-sales';
export { SHOP_STRIPE_WEBHOOK, PLATFORM_STRIPE_WEBHOOK } from './stripe-broker-registry';

function fromStripeEdge(req: Request) {
  // Only the public Worker at this host can forward a request for it to the showcase service.
  const url = new URL(req.url);
  return url.origin === 'https://publish.lefthanddev.com' && url.pathname === PLATFORM_STRIPE_WEBHOOK &&
    req.headers.get('x-publish-stripe-ingress') === '1';
}

/** Stripe retries until the owning Worker's D1 inbox acknowledges the event. */
export async function relayStripeConnect(req: Request, env: BrokerEnv): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (siteContactScope(env, process.env).active) return new Response(null, { status: 404 });
  const unavailable = () => new Response('Stripe Connect delivery unavailable', { status: 503 });
  const body = await req.text();
  const event = parseStripeWebhook(body);
  if (!event) return new Response('Not a Stripe event', { status: 400 });
  const thin = event.object === 'v2.core.event';
  const secret = thin ? env.STRIPE_CONNECT_THIN_SECRET : env.STRIPE_CONNECT_WEBHOOK_SECRET;
  if (!secret) return unavailable();
  const account = routedConnectAccount(event);
  const snapshotProof = !thin && event.type === SNAPSHOT_PROOF_EVENT;
  const check = await verifyWebhookSignature(body, req.headers.get('stripe-signature') ?? '', secret);
  try {
    if (!check.valid) {
      const claimedAccount = account ?? (snapshotProof ? (event as { account?: unknown }).account : null);
      if (check.error === 'no matching signature' && event.livemode === true && typeof claimedAccount === 'string' && fromStripeEdge(req)) {
        // A different Stripe customer can point their own destination here. Only our accounts can affect readiness.
        const registered = await env.DB.prepare('SELECT 1 FROM stripe_broker_sites WHERE account_id = ?').bind(claimedAccount).first();
        if (registered) await invalidateStripeWebhookProof(env, thin);
      }
      return new Response('Invalid Stripe signature', { status: 400 });
    }
    if (event.livemode === false || (!account && !snapshotProof)) return new Response(null, { status: 204 });
    if (event.livemode !== true) return unavailable();

    await recordStripeWebhookProof(env, thin);
    // The account update is subscribed solely as a proof of snapshot delivery during live onboarding.
    if (snapshotProof) return new Response(null, { status: 204 });
    const row = await env.DB.prepare('SELECT site_key FROM stripe_broker_sites WHERE account_id = ?').bind(account).first<{ site_key: string }>();
    const site = row?.site_key;
    if (!site) return unavailable();
    const object = (event as typeof event & { data?: { object?: Record<string, unknown> } }).data?.object;
    await recordBrokerSaleEvent(env.DB, site, event.type, object);
    if (await deliverBrokerEvent(env, site, body, event.id)) return new Response(null, { status: 204 });
  } catch (err) {
    console.error('[stripe-connect] relay delivery failed', err instanceof Error ? err.name : 'unknown');
  }
  return unavailable();
}
