import { beforeAll, describe, expect, it, vi } from 'vitest';
import template from '../domain-connect/lefthanddev.com.publish-shop.json';
import { FALLBACK_ORIGIN } from '@/lib/custom-domains';
import { DOMAIN_CONNECT_RETURN } from '@/lib/shop-domain-types';
import { domainConnectReturnSite, shopDomainConnect } from '@/lib/shop-domain-connect';

const setup = { hostname: 'www.example.com', proof: 'publish-domain=8cc5795a-7b12-46b7-8ffb-70f15027a4ee' };
const master = 'test-only-domain-connect-return-secret';
const site = 'sample-shop';
const cloudflareApi = 'https://api.cloudflare.com/client/v4/dns/domainconnect';
const cloudflareUx = 'https://dash.cloudflare.com/domainconnect';
const templatePath = '/v2/domainTemplates/providers/lefthanddev.com/services/publish-shop';
let keys: CryptoKeyPair;
let privateKey: string;

beforeAll(async () => {
  keys = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  const der = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  privateKey = btoa(String.fromCharCode(...new Uint8Array(der)));
});

function env(approved = 'cloudflare') {
  return { DOMAIN_CONNECT_PRIVATE_KEY: privateKey, DOMAIN_CONNECT_KEY_LABEL: '_dcpubkeyv1', DOMAIN_CONNECT_APPROVED_PROVIDERS: approved };
}

function network(input: {
  discovery?: string; settings?: object; installed?: boolean; deprecated?: boolean; delegate?: boolean;
  provider?: 'godaddy' | 'ionos';
} = {}) {
  const api = input.provider === 'godaddy' ? 'https://domainconnect.api.godaddy.com'
    : input.provider === 'ionos' ? 'https://api.domainconnect.ionos.com' : cloudflareApi;
  const ux = input.provider === 'godaddy' ? 'https://domainconnect.godaddy.com'
    : input.provider === 'ionos' ? 'https://domainconnect.ionos.com' : cloudflareUx;
  const nameserver = input.provider === 'godaddy' ? 'ns23.domaincontrol.com.'
    : input.provider === 'ionos' ? 'ns1060.ui-dns.org.' : 'alice.ns.cloudflare.com.';
  const providerId = input.provider === 'godaddy' ? 'godaddy.com'
    : input.provider === 'ionos' ? 'ionos.com' : 'cloudflare.com';
  return vi.fn<typeof fetch>(async (request, init) => {
    const url = new URL(String(request));
    expect(init?.redirect).toBe('manual');
    if (url.hostname === 'cloudflare-dns.com') {
      const name = url.searchParams.get('name');
      const record = (type: number, data: string, owner = name) => ({ name: `${owner}.`, type, data });
      if (name === 'example.com' || (input.delegate && name === setup.hostname)) {
        return Response.json({ Status: 0, Answer: [record(2, nameserver)] });
      }
      if (name === '_domainconnect.example.com') {
        const prefix = JSON.stringify(input.discovery ?? api.slice(8));
        return Response.json({ Status: 0, Answer: [
          record(5, '_domainconnect.provider.example.'), record(16, prefix, '_domainconnect.provider.example'),
        ] });
      }
      return Response.json({ Status: 0 });
    }
    if (url.href === `${api}/v2/example.com/settings`) {
      return Response.json(input.settings ?? { providerId, urlAPI: api, urlSyncUX: ux });
    }
    if (url.href === `${api}${templatePath}`) {
      if (input.installed === false) return new Response(null, { status: 404 });
      return input.deprecated ? Response.json({ version: 0 }) : new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected request to ${url.hostname}`);
  });
}

describe('the synchronous Domain Connect option', () => {
  it('uses the existing website and ownership records in the submitted template', () => {
    expect(template.hostRequired).toBe(true);
    expect(template.records).toEqual([
      expect.objectContaining({ type: 'CNAME', host: '@', pointsTo: FALLBACK_ORIGIN }),
      expect.objectContaining({ type: 'TXT', host: '_publish', data: 'publish-domain=%verification%' }),
    ]);
  });

  it('offers the button only with approval, a valid key and a current installed template', async () => {
    const fetcher = network();
    expect(await shopDomainConnect(env(''), setup, site, master, fetcher, false)).toBeUndefined();
    expect(await shopDomainConnect({ ...env(), DOMAIN_CONNECT_PRIVATE_KEY: 'invalid-key' }, setup, site, master, fetcher, false)).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await shopDomainConnect(env(), setup, site, master, network({ installed: false }), true)).toBeUndefined();
    expect(await shopDomainConnect(env(), setup, site, master, network({ deprecated: true }), true)).toBeUndefined();
    expect(await shopDomainConnect(env(), setup, site, master, fetcher, false)).toEqual({ provider: 'Cloudflare' });
  });

  it.each([['godaddy', 'GoDaddy'], ['ionos', 'IONOS']] as const)('supports approved %s settings and a CNAME-based discovery answer', async (provider, name) => {
    const fetcher = network({ provider });
    expect(await shopDomainConnect(env(provider), setup, site, master, fetcher, false)).toEqual({ provider: name });
    expect(await shopDomainConnect(env('cloudflare'), setup, site, master, fetcher, false)).toBeUndefined();
  });

  it('falls back for unlisted discovery and consent destinations without requesting them', async () => {
    const forgedDns = network({ discovery: 'unlisted.example/dns' });
    expect(await shopDomainConnect(env(), setup, site, master, forgedDns, true)).toBeUndefined();
    expect(forgedDns.mock.calls.every(([url]) => new URL(String(url)).hostname === 'cloudflare-dns.com')).toBe(true);
    const forgedSettings = network({ settings: { providerId: 'cloudflare.com', urlAPI: 'https://unlisted.example', urlSyncUX: cloudflareUx } });
    expect(await shopDomainConnect(env(), setup, site, master, forgedSettings, true)).toBeUndefined();
    expect(forgedSettings.mock.calls.some(([url]) => String(url).includes(templatePath))).toBe(false);
    const forgedUx = network({ settings: { providerId: 'cloudflare.com', urlAPI: cloudflareApi, urlSyncUX: 'https://unlisted.example' } });
    expect(await shopDomainConnect(env(), setup, site, master, forgedUx, true)).toBeUndefined();
  });

  it('does not offer a template when the custom hostname is a delegated zone apex', async () => {
    expect(await shopDomainConnect(env(), setup, site, master, network({ delegate: true }), true)).toBeUndefined();
  });

  it('signs the canonical query and authenticates the return destination independently', async () => {
    const result = await shopDomainConnect(env(), setup, site, master, network(), true);
    const url = new URL(result!.url!);
    expect(url.href.startsWith(`${cloudflareUx}${templatePath}/apply?`)).toBe(true);
    expect(url.searchParams.get('domain')).toBe('example.com');
    expect(url.searchParams.get('host')).toBe('www');
    expect(url.searchParams.get('verification')).toBe(setup.proof.split('=')[1]);
    expect(url.searchParams.get('key')).toBe('_dcpubkeyv1');
    expect([...url.searchParams.keys()].at(-1)).toBe('sig');
    const canonical = url.search.slice(1).split('&key=')[0];
    const signature = Uint8Array.from(atob(url.searchParams.get('sig')!), (char) => char.charCodeAt(0));
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keys.publicKey, signature, new TextEncoder().encode(canonical))).toBe(true);
    const callback = new URL(url.searchParams.get('redirect_uri')!);
    expect(callback.origin).toBe('https://publish.lefthanddev.com');
    expect(callback.pathname.startsWith(`${DOMAIN_CONNECT_RETURN}/`)).toBe(true);
    const ticket = callback.pathname.split('/').at(-1)!;
    expect(await domainConnectReturnSite(ticket, master)).toBe(site);
    expect(await domainConnectReturnSite(ticket.replace(site, 'other-shop'), master)).toBeUndefined();
    expect(await domainConnectReturnSite(ticket, master, Date.now() + 3600_000)).toBeUndefined();
  });
});
