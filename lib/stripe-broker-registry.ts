import { stagingUrl } from './hosted-stage';
import { usableMaster } from './handoff-secret';
import { siteBrokerSecret } from './stripe-broker-client';
import { hmac } from './signed-report';
import { isSafeSiteKey } from './site-config';
import { isSiteKey, SITES } from './sites';
import { connectStripe, STRIPE_CONNECT_API_VERSION, STRIPE_SHOP_API_VERSION } from './stripe-sdk';
import { SNAPSHOT_EVENTS, THIN_EVENTS } from './stripe-connect-events';

export const PLATFORM_STRIPE_WEBHOOK = '/api/publish/stripe-connect';
const WEBHOOK_URL = `https://publish.lefthanddev.com${PLATFORM_STRIPE_WEBHOOK}`;
export const SNAPSHOT_PROOF_EVENT = 'account.updated';

export const SHOP_STRIPE_WEBHOOK = '/api/stripe/webhook';
export const RELAY_SIGNATURE = 'x-publish-stripe-signature';
export const RELAY_RECEIPT = 'x-publish-stripe-event';
export const stripeRelayKey = (siteSecret: string) => hmac(siteSecret, 'publiSH Stripe Connect webhook relay');
export const PROBE_TYPE = 'publiSH.connect.probe';

export interface BrokerSite {
  site_key: string;
  account_id: string | null;
  seller_email: string;
  seller_country: string;
  seller_website: string;
  seller_name: string | null;
  provision_key: string | null;
  fixed_live: number;
  allow_quotes: number;
  order_exclusion_cents: number;
  order_exclusion_bps: number;
}
export interface BrokerEnv {
  DB: D1Database;
  PUBLISH_LOGIN_SITES?: unknown;
  STRIPE_CONNECT_BROKER_MASTER?: string;
  STRIPE_CONNECT_PLATFORM_KEY?: string;
  STRIPE_CONNECT_WEBHOOK_SECRET?: string;
  STRIPE_CONNECT_THIN_SECRET?: string;
  STRIPE_CONNECT_SNAPSHOT_DESTINATION?: string;
  STRIPE_CONNECT_THIN_DESTINATION?: string;
}

export function brokerSite(db: D1Database, site: string) {
  return db.prepare('SELECT * FROM stripe_broker_sites WHERE site_key = ?').bind(site).first<BrokerSite>();
}

export async function brokerOrigin(db: D1Database, key: string): Promise<string | null> {
  if (key === 'showcase') return null;
  if (isSiteKey(key)) return new URL(SITES[key].legal.siteUrl).origin;
  if (!isSafeSiteKey(key)) return null;
  const row = await db.prepare('SELECT 1 FROM hosted_sites WHERE site_key = ?').bind(key).first();
  return row ? stagingUrl(key) : null;
}

export async function deliverBrokerEvent(env: BrokerEnv, site: string, raw: string, id: string): Promise<boolean> {
  const origin = await brokerOrigin(env.DB, site);
  if (!origin || !usableMaster(env.STRIPE_CONNECT_BROKER_MASTER)) return false;
  const key = await stripeRelayKey(await siteBrokerSecret(env.STRIPE_CONNECT_BROKER_MASTER, site));
  const time = Math.floor(Date.now() / 1000);
  const signed = await hmac(key, `${time}.${raw}`);
  const res = await fetch(new URL(SHOP_STRIPE_WEBHOOK, origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json', [RELAY_SIGNATURE]: `t=${time},v1=${signed}` },
    body: raw, redirect: 'manual', signal: AbortSignal.timeout(3000),
  });
  return res.status === 204 && res.headers.get(RELAY_RECEIPT) === id;
}

function destinationSettings(env: BrokerEnv, thin: boolean) {
  const id = thin ? env.STRIPE_CONNECT_THIN_DESTINATION : env.STRIPE_CONNECT_SNAPSHOT_DESTINATION;
  const secret = thin ? env.STRIPE_CONNECT_THIN_SECRET : env.STRIPE_CONNECT_WEBHOOK_SECRET;
  return id && /^ed_[A-Za-z0-9_]+$/.test(id) && secret ? { id, secret } : null;
}

const signingFingerprint = (master: string, id: string, secret: string) => hmac(master, `Stripe webhook proof:${id}:${secret}`);

export async function recordStripeWebhookProof(env: BrokerEnv, thin: boolean) {
  const destination = destinationSettings(env, thin);
  if (!destination || !usableMaster(env.STRIPE_CONNECT_BROKER_MASTER)) return;
  const { id, secret } = destination;
  const fingerprint = await signingFingerprint(env.STRIPE_CONNECT_BROKER_MASTER, id, secret);
  await env.DB.prepare(`INSERT INTO stripe_broker_webhook_proof (destination_id, signing_fingerprint)
    VALUES (?, ?) ON CONFLICT(destination_id) DO UPDATE SET signing_fingerprint = excluded.signing_fingerprint`).bind(id, fingerprint).run();
}

export async function invalidateStripeWebhookProof(env: BrokerEnv, thin: boolean) {
  const destination = destinationSettings(env, thin);
  const master = env.STRIPE_CONNECT_BROKER_MASTER;
  if (!destination || !usableMaster(master)) return;
  const { id, secret } = destination;
  await env.DB.prepare('DELETE FROM stripe_broker_webhook_proof WHERE destination_id = ? AND signing_fingerprint = ?')
    .bind(id, await signingFingerprint(master, id, secret)).run();
}

/** Stripe does not expose existing signing secrets. Check its configuration and separately require a verified delivery. */
export async function stripeDestinationsReady(env: BrokerEnv, requireProof: boolean): Promise<boolean> {
  const key = env.STRIPE_CONNECT_PLATFORM_KEY;
  const master = env.STRIPE_CONNECT_BROKER_MASTER;
  if (!key || !usableMaster(master)) return false;
  try {
    const checks = await Promise.all([false, true].map(async (thin) => {
      const destination = destinationSettings(env, thin);
      if (!destination) return false;
      const { id, secret } = destination;
      const endpoint = await connectStripe(key).v2.core.eventDestinations.retrieve(id, { include: ['webhook_endpoint.url'] },
        { apiVersion: STRIPE_CONNECT_API_VERSION, timeout: 2500, maxNetworkRetries: 0 });
      const expectedEvents = thin ? THIN_EVENTS : [...SNAPSHOT_EVENTS, SNAPSHOT_PROOF_EVENT];
      if (endpoint.id !== id || endpoint.livemode !== true || endpoint.status !== 'enabled' ||
        endpoint.type !== 'webhook_endpoint' || endpoint.webhook_endpoint?.url !== WEBHOOK_URL ||
        endpoint.event_payload !== (thin ? 'thin' : 'snapshot') ||
        endpoint.events_from?.length !== 1 || endpoint.events_from[0] !== (thin ? '@self' : '@accounts') ||
        (!thin && endpoint.snapshot_api_version !== STRIPE_SHOP_API_VERSION) ||
        !expectedEvents.every((event) => endpoint.enabled_events.includes(event))) return false;
      if (!requireProof) return true;
      const row = await env.DB.prepare('SELECT signing_fingerprint FROM stripe_broker_webhook_proof WHERE destination_id = ?')
        .bind(id).first<{ signing_fingerprint: string }>();
      return row?.signing_fingerprint === await signingFingerprint(master, id, secret);
    }));
    return checks.every(Boolean);
  } catch {
    return false;
  }
}

export function probeConnectInbox(env: BrokerEnv, site: BrokerSite, allowUnbound = false) {
  const id = crypto.randomUUID();
  return deliverBrokerEvent(env, site.site_key, JSON.stringify({ id, type: PROBE_TYPE, account: site.account_id, allowUnbound }), id);
}
