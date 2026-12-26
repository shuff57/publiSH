import { after } from 'next/server';
import { getD1 } from '@/lib/db';
import { getStripeEnv, verifyWebhookSignature } from '@/lib/stripe';
import { connectConfig } from '@/lib/stripe-connect';
import { enqueueConnectEvent, liveConnectEventKey, parseStripeWebhook, processConnectEvent } from '@/lib/stripe-connect-events';
import { PROBE_TYPE, RELAY_RECEIPT, RELAY_SIGNATURE, stripeRelayKey } from '@/lib/stripe-broker-registry';
import { connectSellerRow } from '@/lib/stripe-connect-store';
import { usableMaster } from '@/lib/handoff-secret';
import { stripeEnv, UNKNOWN_SHOP_STAGE } from '@/lib/stripe-mode';
import { handleShopStripeEvent, type ShopStripeEvent } from '@/lib/stripe-shop-events';

export async function POST(req: Request) {
  const env = stripeEnv();
  if (env.SHOP_ENV === UNKNOWN_SHOP_STAGE) return new Response('Shop stage unavailable', { status: 503 });
  const connect = connectConfig();
  const rawBody = await req.text();
  const event = parseStripeWebhook(rawBody);
  if (!event) return new Response('Not a Stripe event', { status: 400 });

  const relay = req.headers.get(RELAY_SIGNATURE);
  if (relay !== null && (env.STRIPE_CONNECT_WEBHOOK_RELAY !== 'publish' || !usableMaster(env.STRIPE_CONNECT_BROKER_KEY))) return new Response('Webhook relay unavailable', { status: 503 });
  const secret = relay !== null ? await stripeRelayKey(env.STRIPE_CONNECT_BROKER_KEY!) : connect
    ? (event.object === 'v2.core.event' ? connect.thinSecret : connect.webhookSecret)
    : getStripeEnv().webhookSecret;
  if (!secret) return new Response('Webhook secret not configured', { status: 503 });

  const check = await verifyWebhookSignature(rawBody, relay ?? req.headers.get('stripe-signature') ?? '', secret);
  if (!check.valid) return new Response(`Invalid signature: ${check.error}`, { status: 400 });

  if (relay !== null) {
    const db = getD1();
    if (event.type === PROBE_TYPE) {
      const seller = await connectSellerRow(db);
      const { account: expected, allowUnbound } = event as typeof event & { account?: string; allowUnbound?: boolean };
      const saved = seller?.mode === 'live' ? seller.account_id : null;
      if ((saved && saved !== expected) || (!saved && expected && allowUnbound !== true)) return new Response('Seller is not bound', { status: 409 });
      await db.batch([
        db.prepare('SELECT event_id, payload, next_attempt_at FROM stripe_connect_events LIMIT 0'),
        db.prepare('INSERT INTO stripe_connect_inbox_probe (id, nonce) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET nonce = excluded.nonce').bind(event.id),
      ]);
      return new Response(null, { status: 204, headers: { [RELAY_RECEIPT]: event.id } });
    }
    const id = await enqueueConnectEvent(db, event, true);
    if (!id) return new Response(null, { status: 422 });
    const key = liveConnectEventKey();
    if (key) after(async () => { await processConnectEvent(db, key, id); });
    return new Response(null, { status: 204, headers: { [RELAY_RECEIPT]: id } });
  }

  if (!connect) {
    const snapshot = event as ShopStripeEvent;
    if (snapshot.account) return Response.json({ received: true, ignored: true });
    return handleShopStripeEvent(snapshot);
  }

  if (event.livemode !== (connect.mode === 'live')) return Response.json({ received: true, ignored: true });
  const db = getD1();
  const id = await enqueueConnectEvent(db, event);
  if (!id) return Response.json({ received: true, ignored: true });
  if (connect.secretKey) after(async () => { await processConnectEvent(db, connect.secretKey!, id); });
  return Response.json({ received: true });
}
