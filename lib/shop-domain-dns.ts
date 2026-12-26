import { getDomain } from 'tldts';
import { FALLBACK_ORIGIN, type DnsRecord } from './custom-domains';
import { readDomainInput } from './site-domain';
import { identifyDnsProvider } from './shop-domain-providers';
import { DOH_URL, txtData } from './site-mail';
import type { DomainDns, DomainRecordState } from './shop-domain-types';

export function shopDomainAddress(input: string) {
  const read = readDomainInput(input);
  if (!('host' in read)) return null;
  const root = getDomain(read.host, { allowPrivateDomains: true });
  if (!root) return null;
  const hostname = read.host === root ? `www.${root}` : read.host;
  if (hostname.length > 244) return null;
  return { hostname, bare: hostname === `www.${root}` ? root : undefined, typedBare: read.host === root || undefined };
}

/** example.com, example.co.uk: the address bought at a registrar, with nothing before it. */
export const isBareDomain = (host: string) => getDomain(host, { allowPrivateDomains: true }) === host;

/** A bare domain whose own DNS is at Cloudflare can take the CNAME itself: Cloudflare flattens a CNAME at the root. */
const isCloudflareApex = (host: string, dns: DomainDns) => dns.provider === 'cloudflare' && dns.zone === host && isBareDomain(host);

/** Whether the Cloudflare sign-in can add this address: a name inside its zone, or a bare domain on Cloudflare. */
export const cloudflareCanAdd = (host: string, dns: DomainDns) =>
  dns.provider === 'cloudflare' && !!dns.zone && (host.endsWith(`.${dns.zone}`) || isCloudflareApex(host, dns));

/** A name that is the whole of its own DNS settings can't usually take a CNAME. Cloudflare's bare domains can. */
export const needsSubdomain = (host: string, dns: DomainDns) => dns.zone === host && !isCloudflareApex(host, dns);

type Answer = { name: string; type: number; data: string };
type DnsReply = { Status?: number; Answer?: Answer[]; Authority?: Answer[] };
const cleanName = (name: string) => name.toLowerCase().replace(/\.$/, '');
const exact = (rows: Answer[] | undefined, name: string, type: number) =>
  (rows ?? []).filter((row) => row.type === type && cleanName(row.name) === name).map((row) => row.data);

export async function lookupShopDns(fetcher: typeof fetch, name: string, type: string): Promise<DnsReply | null> {
  try {
    const response = await fetcher(`${DOH_URL}?${new URLSearchParams({ name, type })}`, {
      headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(3500), redirect: 'manual',
    });
    const result = response.ok ? await response.json() as DnsReply : null;
    return result?.Status === 0 || result?.Status === 3 ? result : null;
  } catch {
    return null;
  }
}

export async function detectShopDnsProvider(fetcher: typeof fetch, host: string) {
  const result = await lookupShopDns(fetcher, host, 'NS');
  if (!result) return {};
  const ns = exact(result.Answer, host, 2);
  if (ns.length) return { zone: host, provider: identifyDnsProvider(ns) };
  const root = getDomain(host, { allowPrivateDomains: true });
  // A negative answer usually contains the authoritative zone's SOA. Respect delegated subdomains.
  if (!root) return {};
  const authority = (reply: DnsReply | null, name: string) => reply?.Authority?.filter((answer) => answer.type === 6)
    .map((answer) => cleanName(answer.name)).find((zone) => (zone === root || zone.endsWith(`.${root}`)) &&
      (name === zone || name.endsWith(`.${zone}`)));
  let zone = authority(result, host);
  const parent = host.slice(host.indexOf('.') + 1);
  // Once the CNAME is in place, the answer can contain the target's SOA. Look up the shop's parent before assuming its zone.
  if (!zone && parent !== root && parent.endsWith(`.${root}`)) {
    const reply = await lookupShopDns(fetcher, parent, 'NS');
    const parentNs = exact(reply?.Answer, parent, 2);
    if (parentNs.length) return { zone: parent, provider: identifyDnsProvider(parentNs) };
    zone = authority(reply, parent);
    if (!zone) return {};
  }
  zone ??= root;
  if (zone === host) return { zone };
  const nameservers = exact((await lookupShopDns(fetcher, zone, 'NS'))?.Answer, zone, 2);
  return { zone, provider: identifyDnsProvider(nameservers) };
}

export function ownershipRecord(hostname: string, proof: string): DnsRecord {
  return { type: 'TXT', name: `_publish.${hostname}`, value: proof };
}

async function inspectRecord(fetcher: typeof fetch, record: DnsRecord, alias?: Promise<DnsReply | null>): Promise<DomainRecordState> {
  const name = cleanName(record.name);
  const dns = await (alias ?? lookupShopDns(fetcher, name, record.type));
  if (!dns) return 'unknown';
  const match = record.type === 'CNAME'
    ? exact(dns.Answer, name, 5).some((value) => cleanName(value) === cleanName(record.value))
    : exact(dns.Answer, name, 16).some((value) => txtData(value) === record.value);
  return match ? 'found' : 'missing';
}

/**
 * Public records that send email or file transfer to the bare domain's own address: an MX naming it, or naming a name
 * that leads to it, and the usual mail and ftp names leading there. A website record there would take them along. A
 * wildcard alias answers public lookups for the names it covers, so it is followed like any other.
 */
async function mailAtApex(fetcher: typeof fetch, host: string) {
  const targets = [...new Set(exact((await lookupShopDns(fetcher, host, 'MX'))?.Answer, host, 15)
    .map((data) => cleanName(data.split(' ').pop()!)))].slice(0, 5);
  const leadsToHost = async (start: string) => {
    let name = start;
    for (let hop = 0; hop < 5 && name !== host; hop++) {
      const next = exact((await lookupShopDns(fetcher, name, 'CNAME'))?.Answer, name, 5)[0];
      if (!next) return false;
      name = cleanName(next);
    }
    return name === host;
  };
  // A wildcard alias answers for `mail` and `ftp` whether or not anyone set them up. A name nobody uses tells, and then
  // they aren't listed: there'd be no record of theirs to delete. The sign-in still reads the zone's own records.
  const wildcard = await leadsToHost(`publish-wildcard-check.${host}`);
  const found = await Promise.all([
    ...targets.map(async (target) => (await leadsToHost(target) ? `MX ${host} → ${target}` : null)),
    ...(wildcard ? [] : [`mail.${host}`, `ftp.${host}`]).map(async (name) => (await leadsToHost(name) ? `CNAME ${name} → ${host}` : null)),
  ]);
  return found.filter((record) => record !== null);
}

export async function inspectShopDns(fetcher: typeof fetch, host: string, records: DnsRecord[]): Promise<DomainDns> {
  const alias = lookupShopDns(fetcher, host, 'CNAME');
  const [{ zone, provider }, states, aliases, mail] = await Promise.all([
    detectShopDnsProvider(fetcher, host),
    Promise.all(records.map(async (record) => ({ ...record, state: await inspectRecord(fetcher, record,
      record.type === 'CNAME' && cleanName(record.name) === host ? alias : undefined) }))),
    alias,
    isBareDomain(host) ? mailAtApex(fetcher, host) : [],
  ]);
  const conflicts: DomainDns['conflicts'] = exact(aliases?.Answer, host, 5)
    .filter((value) => cleanName(value) !== FALLBACK_ORIGIN)
    .map((value) => ({ name: host, type: 'CNAME', value: cleanName(value) }));
  // A proxied Cloudflare record returns Cloudflare IPs, not the underlying record.
  // Without a known provider we can't distinguish such synthesized answers from real address records.
  if (provider && provider !== 'cloudflare' && aliases && !exact(aliases.Answer, host, 5).length) {
    const answers = await Promise.all([lookupShopDns(fetcher, host, 'A'), lookupShopDns(fetcher, host, 'AAAA')]);
    conflicts.push(...(['A', 'AAAA'] as const).flatMap((type, i) => exact(answers[i]?.Answer, host, i === 0 ? 1 : 28)
      .map((value) => ({ name: host, type, value }))));
  }
  // Cloudflare answers a flattened CNAME with addresses alone, so public DNS can't say whether a root one is there.
  const flattened = isCloudflareApex(host, { provider, zone, records: [], conflicts: [] });
  return { provider, zone, conflicts, ...(mail.length ? { mail } : {}), records: flattened ? states.map((record) =>
    record.type === 'CNAME' && record.state === 'missing' ? { ...record, state: 'unknown' as const } : record) : states };
}
