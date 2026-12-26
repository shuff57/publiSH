import { hmac } from './signed-report';
import { usableMaster } from './handoff-secret';
import { resolveSiteKey } from './sites';
import { stripeEnv } from './stripe-mode';

export const BROKER_PATH = '/api/publish/stripe-broker';
export const BROKER_ORIGIN = 'https://publish.lefthanddev.com';
export const BROKER_TRANSPORT = 'publiSH-live-broker';
export const BROKER_HEADER = 'x-publish-stripe-request';
export const siteBrokerSecret = (master: string, site: string) => hmac(master, `publiSH Stripe Connect site:${resolveSiteKey(site)}`);
export const brokerSigningKey = (siteSecret: string) => hmac(siteSecret, 'publiSH Stripe Connect broker request');

type Operation = { op: 'ready' | 'checkout_ready' | 'status' | 'link' } | { op: 'onboard'; name: string; email: string } |
  { op: 'stripe'; method: string; path: string; form?: string; idempotency?: string };

export async function callStripeBroker(operation: Operation): Promise<Response> {
  const env = stripeEnv();
  const site = resolveSiteKey(env.SITE ?? '');
  const secret = env.STRIPE_CONNECT_BROKER_KEY;
  if (!site || !usableMaster(secret)) throw new Error('Stripe broker credentials unavailable');
  const body = JSON.stringify({ site, ...operation });
  const key = await brokerSigningKey(secret);
  const time = Math.floor(Date.now() / 1000);
  const signed = await hmac(key, `${time}.${body}`);
  return fetch(new URL(BROKER_PATH, BROKER_ORIGIN), {
    method: 'POST', body,
    headers: { 'content-type': 'application/json', [BROKER_HEADER]: `t=${time},v1=${signed}` },
    redirect: 'manual', signal: AbortSignal.timeout(9000),
  });
}

export async function stripeBrokerReady(account?: string): Promise<boolean> {
  try {
    const res = await callStripeBroker({ op: account ? 'checkout_ready' : 'ready' });
    if (!res.ok) return false;
    const result = await res.json() as { ready?: boolean; account?: string };
    return result.ready === true && (!account || result.account === account);
  } catch {
    return false;
  }
}
