// Server only. This module runs on publish-demo and uses the platform's signing secret.
import template from '../domain-connect/lefthanddev.com.publish-shop.json';
import { constantTimeEqual } from './auth/hex';
import { readCapped } from './body-size';
import { isClientHostname } from './custom-domains';
import { txtData } from './site-mail';
import { isSafeSiteKey } from './site-config';
import { detectShopDnsProvider, lookupShopDns } from './shop-domain-dns';
import { domainProviders } from './shop-domain-providers';
import { DOMAIN_CONNECT_RETURN } from './shop-domain-types';
import { hmac } from './signed-report';

// Match complete HTTPS prefixes. DNS records and discovery JSON can never choose the network destination.
const providers = {
  cloudflare: {
    ids: ['cloudflare.com'],
    api: ['https://api.cloudflare.com/client/v4/dns/domainconnect'],
    ux: ['https://dash.cloudflare.com/domainconnect'],
  },
  godaddy: {
    ids: ['godaddy.com', 'godaddy'],
    api: ['https://domainconnect.api.godaddy.com', 'https://api.domainconnect.godaddy.com'],
    ux: ['https://domainconnect.godaddy.com'],
  },
  ionos: {
    ids: ['ionos.com', '1and1.com', 'ionos', '1and1'],
    api: ['https://api.domainconnect.ionos.com', 'https://api.domainconnect.1and1.com'],
    ux: ['https://domainconnect.ionos.com', 'https://domainconnect.1and1.com'],
  },
};

const templatePath = `/v2/domainTemplates/providers/${template.providerId}/services/${template.serviceId}`;
const callbackHost = template.syncRedirectDomain;
const returnLifetime = 3600;
const challengePattern = /^publish-domain=([a-f0-9-]{36})$/;
const keyHostPattern = /^_[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$/;

type ConnectSetup = { hostname: string; proof: string };
type Discovery = { provider: string; zone: string; host: string; ux: string };

function connectConfig(env: Record<string, unknown>) {
  const privateKey = env.DOMAIN_CONNECT_PRIVATE_KEY;
  const label = env.DOMAIN_CONNECT_KEY_LABEL;
  const allowlist = env.DOMAIN_CONNECT_APPROVED_PROVIDERS;
  if (typeof privateKey !== 'string' || !privateKey || privateKey.length > 8192 || typeof label !== 'string' || !keyHostPattern.test(label) ||
      typeof allowlist !== 'string' || !allowlist.trim()) return;
  const approved = new Set(allowlist.split(',').map((name) => name.trim()).filter((name) => Object.hasOwn(providers, name)));
  if (approved.size) return { privateKey, label, approved };
}

export const shopDomainConnectConfigured = (env: Record<string, unknown>) => Boolean(connectConfig(env));

function allowedPrefix(raw: unknown, prefixes: string[]) {
  if (typeof raw !== 'string') return;
  const prefix = raw.trim().replace(/\/$/, '');
  return prefixes.find((candidate) => candidate === prefix);
}

async function providerGet(fetcher: typeof fetch, url: string) {
  return fetcher(url, {
    headers: { accept: 'application/json' },
    redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(3500),
  });
}

async function dnsDiscoveryPrefix(fetcher: typeof fetch, zone: string, allowed: string[]) {
  const name = `_domainconnect.${zone}`;
  const reply = await lookupShopDns(fetcher, name, 'TXT');
  const answers = reply?.Answer ?? [];
  const normalize = (value: string) => value.toLowerCase().replace(/\.$/, '');
  const seen = new Set<string>();
  let current = name;
  // Resolvers can return the TXT record at the target of a CNAME, in the same answer.
  for (let hop = 0; hop < 8 && !seen.has(current); hop++) {
    seen.add(current);
    const owner = answers.filter((answer) => normalize(answer.name) === current);
    const candidates = new Set(owner.filter((answer) => answer.type === 16)
      .map((answer) => allowedPrefix(`https://${txtData(answer.data).trim().replace(/\.$/, '')}`, allowed)).filter(Boolean));
    if (candidates.size === 1) return candidates.values().next().value;
    if (candidates.size > 1) return;
    const target = owner.find((answer) => answer.type === 5);
    if (!target) return;
    current = normalize(target.data);
  }
}

async function discover(fetcher: typeof fetch, hostname: string, approved: Set<string>): Promise<Discovery | undefined> {
  const { provider, zone } = await detectShopDnsProvider(fetcher, hostname);
  if (!provider || !zone || !isClientHostname(zone) || !hostname.endsWith(`.${zone}`) ||
      !Object.hasOwn(providers, provider) || !approved.has(provider)) return;
  const known = providers[provider as keyof typeof providers];
  const prefix = await dnsDiscoveryPrefix(fetcher, zone, known.api);
  if (!prefix) return;
  const response = await providerGet(fetcher, `${prefix}/v2/${zone}/settings`);
  if (!response.ok) return;
  const body = await readCapped(response, 8192);
  if (!body.ok) return;
  const settings = JSON.parse(body.text) as { providerId?: string; urlSyncUX?: string; urlAPI?: string; crit?: unknown };
  if (typeof settings?.providerId !== 'string' || !known.ids.includes(settings.providerId.toLowerCase())) return;
  if (settings.crit !== undefined && (!Array.isArray(settings.crit) ||
      settings.crit.some((key) => !['providerId', 'urlSyncUX', 'urlAPI'].includes(key)))) return;
  const api = allowedPrefix(settings.urlAPI, known.api);
  const ux = allowedPrefix(settings.urlSyncUX, known.ux);
  if (!api || !ux) return;
  const available = await providerGet(fetcher, `${api}${templatePath}`);
  if (!available.ok) return;
  const advertised = await readCapped(available, 8192);
  if (!advertised.ok) return;
  // The endpoint can return an empty response, a version, or the template object.
  if (advertised.text.trim()) {
    const result = JSON.parse(advertised.text) as { version?: number; providerId?: string; serviceId?: string };
    if (!result || typeof result !== 'object' || Array.isArray(result) ||
        (result.version !== undefined && result.version !== template.version) ||
        (result.providerId !== undefined && result.providerId !== template.providerId) ||
        (result.serviceId !== undefined && result.serviceId !== template.serviceId)) return;
  }
  return { provider: domainProviders[provider].name, zone, host: hostname.slice(0, -zone.length - 1), ux };
}

async function signingKey(raw: string) {
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(raw), (char) => char.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return (key.algorithm as RsaHashedKeyAlgorithm).modulusLength >= 2048 ? key : undefined;
}

const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const returnMessage = (payload: string) => `publiSH Domain Connect return\n${payload}`;

async function returnUrl(site: string, master: string) {
  const expires = Math.floor(Date.now() / 1000) + returnLifetime;
  const payload = `${site}.${expires}.${crypto.randomUUID()}`;
  return `https://${callbackHost}${DOMAIN_CONNECT_RETURN}/${payload}.${await hmac(master, returnMessage(payload))}`;
}

/** The callback can only determine which shop to return to. It cannot confirm DNS or authorize changes. */
export async function domainConnectReturnSite(ticket: string, master: string, now = Date.now()) {
  const match = /^([a-z0-9-]{1,63})\.(\d{10})\.([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(ticket);
  if (!match) return;
  const [, site, expires, nonce, signature] = match;
  const seconds = Math.floor(now / 1000);
  if (!isSafeSiteKey(site) || Number(expires) <= seconds || Number(expires) > seconds + returnLifetime) return;
  if (constantTimeEqual(signature, await hmac(master, returnMessage(`${site}.${expires}.${nonce}`)))) return site;
}

export async function shopDomainConnect(
  env: Record<string, unknown>, setup: ConnectSetup, site: string, master: string, fetcher: typeof fetch, apply: boolean,
) {
  const config = connectConfig(env);
  if (!config || !isClientHostname(setup.hostname) || !isSafeSiteKey(site)) return;
  const challenge = challengePattern.exec(setup.proof)?.[1];
  if (!challenge) return;
  try {
    const key = await signingKey(config.privateKey);
    if (!key) return;
    const target = await discover(fetcher, setup.hostname, config.approved);
    if (!target) return;
    if (!apply) return { provider: target.provider };
    // RFC 3986 encoding and lexicographic parameter order are part of the signature input.
    const query = `domain=${encode(target.zone)}&host=${encode(target.host)}&redirect_uri=${encode(await returnUrl(site, master))}&verification=${encode(challenge)}`;
    const signed = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(query));
    const signature = btoa(String.fromCharCode(...new Uint8Array(signed)));
    // Cloudflare requires sig to be last. The signature covers every parameter except key and sig.
    const url = `${target.ux}${templatePath}/apply?${query}&key=${encode(config.label)}&sig=${encode(signature)}`;
    return { provider: target.provider, url };
  } catch {
    // A missing template, unhealthy provider or unavailable signer all use the same manual flow.
    return;
  }
}
