import { FALLBACK_ORIGIN, type DnsRecord } from './custom-domains';
import { txtData } from './site-mail';
import type { CloudflareConflict } from './shop-domain-types';

type CloudflareRecord = { name: string; type: string; content: string; proxied?: boolean;
  meta?: { read_only?: boolean; origin_worker_id?: string } };
const cleanName = (name: string) => name.toLowerCase().replace(/\.$/, '');

export function cloudflareDns(fetcher: typeof fetch, token: string, signal: AbortSignal) {
  async function api<T>(path: string, filters?: URLSearchParams, body?: object) {
    const url = new URL(`/client/v4${path}`, 'https://api.cloudflare.com');
    if (filters) url.search = filters.toString();
    const res = await fetcher(url, {
      method: body ? 'POST' : 'GET', redirect: 'manual', signal,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error('Cloudflare DNS request failed');
    const data = await res.json() as { success?: boolean; result?: T; result_info?: { total_pages?: number; total_count?: number; cursor?: string } };
    if (!data.success || !data.result) throw new Error('Unexpected Cloudflare DNS response');
    if (filters && (!Array.isArray(data.result) || data.result_info?.cursor || (data.result_info?.total_pages ?? 1) > 1 ||
        (data.result_info?.total_count ?? 0) > data.result.length || data.result.length >= Number(filters.get('per_page')))) {
      throw new Error('Cloudflare returned an incomplete list');
    }
    return data.result;
  }

  return {
    async zone(name: string) {
      const zones = await api<{ id: string; name: string; status: string; type: string }[]>('/zones',
        new URLSearchParams({ name, status: 'active', type: 'full', per_page: '50' }));
      const exact = zones.filter((zone) => zone.name === name && zone.status === 'active' && zone.type === 'full');
      return exact.length === 1 && /^[a-f0-9]{32}$/.test(exact[0].id) ? exact[0].id : null;
    },
    async list(zone: string, name: string) {
      const rows = await api<CloudflareRecord[]>(`/zones/${zone}/dns_records`,
        new URLSearchParams({ 'name.exact': name, per_page: '100' }));
      return rows.filter((record) => cleanName(record.name) === name);
    },
    async ofType(zone: string, type: 'MX' | 'CNAME') {
      return api<CloudflareRecord[]>(`/zones/${zone}/dns_records`, new URLSearchParams({ type, per_page: '1000' }));
    },
    async delegated(zone: string, name: string, zoneName: string) {
      const rows = await api<CloudflareRecord[]>(`/zones/${zone}/dns_records`,
        new URLSearchParams({ shadowing_name: name, type: 'NS', per_page: '100' }));
      // NS records on the zone's own name hand nothing to other DNS settings.
      return rows.some((record) => cleanName(record.name) !== zoneName);
    },
    async wildcards(zone: string, host?: string) {
      const rows = await api<CloudflareRecord[]>(`/zones/${zone}/dns_records`,
        new URLSearchParams({ 'name.startswith': '*.', per_page: '100' }));
      return rows.filter((record) => {
        const name = cleanName(record.name);
        return name.startsWith('*.') && (!host || host.endsWith(name.slice(1)));
      });
    },
    async create(zone: string, record: DnsRecord, comment: string) {
      await api(`/zones/${zone}/dns_records`, undefined, {
        type: record.type, name: record.name, ttl: 1, comment,
        content: record.type === 'TXT' ? JSON.stringify(record.value) : record.value,
        ...(record.type === 'CNAME' ? { proxied: false } : {}),
      });
    },
  };
}

const conflict = ({ type, name, content }: CloudflareRecord): CloudflareConflict => ({ type, name: cleanName(name), value: content });

const ADDRESS_TYPES = ['A', 'AAAA', 'CNAME'];

/**
 * A CNAME takes over its whole name, so anything else already there (mail and text records too) is a conflict.
 * The zone's own name (`apex`) is different: Cloudflare flattens a CNAME there, so mail, text, NS and CAA records stay
 * beside it and only another website address is in the way.
 * Any wildcard covering the name is one as well, whatever its type: a new record there switches the wildcard off.
 */
export function cloudflareWebsiteRecords(host: string, rows: CloudflareRecord[], apex: boolean) {
  const matches = (row: CloudflareRecord) => cleanName(row.name) === host && row.type === 'CNAME' &&
    row.proxied === false && cleanName(row.content) === FALLBACK_ORIGIN;
  const blocking = rows.filter((row) => !matches(row) && (!apex || ADDRESS_TYPES.includes(row.type)));
  return { conflicts: blocking.map(conflict), exists: rows.some(matches), heldBy: heldBy(blocking) };
}

/**
 * A Worker or Pages custom domain keeps a record of its own, which its owner removes there. A Worker's is a read-only,
 * proxied placeholder address; a Pages one is a CNAME to the project.
 */
function heldBy(rows: CloudflareRecord[]): 'worker' | 'pages' | undefined {
  if (rows.some((row) => (row.type === 'A' || row.type === 'AAAA') &&
    (row.meta?.read_only || row.meta?.origin_worker_id || (row.proxied && row.content === '100::')))) return 'worker';
  if (rows.some((row) => row.type === 'CNAME' && cleanName(row.content).endsWith('.pages.dev'))) return 'pages';
}

/** Names that programs use to reach a mail or file server. */
const SERVER_NAMES = /^(mail|smtp|imap|pop3?|webmail|ftp|autodiscover|autoconfig)\./;

/**
 * The records that send email or file transfer to the bare domain's own address: an MX whose server ends up there, and a
 * mail or ftp name that is an alias leading there. A CNAME at the domain would take them along.
 *
 * A name ends up there through its CNAMEs, or, when it has no record of its own, through the closest wildcard's.
 * `hasRecord` says whether a name has any record.
 */
export async function cloudflareMailAtApex(apex: string, mx: CloudflareRecord[], cnames: CloudflareRecord[],
  wildcards: CloudflareRecord[], hasRecord: (name: string) => Promise<boolean>) {
  const leadsToApex = async (start: string) => {
    const seen = new Set<string>();
    let name = cleanName(start);
    while (name !== apex && name.endsWith(`.${apex}`) && !seen.has(name)) {
      seen.add(name);
      let alias = cnames.find((row) => cleanName(row.name) === name);
      if (!alias) {
        if (await hasRecord(name)) return false;
        const covering = wildcards.filter((row) => name.endsWith(cleanName(row.name).slice(1)))
          .sort((a, b) => b.name.length - a.name.length);
        alias = covering.find((row) => row.type === 'CNAME' && cleanName(row.name) === cleanName(covering[0].name));
        if (!alias) return false;
      }
      name = cleanName(alias.content);
    }
    return name === apex;
  };
  const rows = [...mx, ...cnames.filter((row) => SERVER_NAMES.test(cleanName(row.name)))];
  const uses = await Promise.all(rows.map((row) => leadsToApex(row.type === 'MX' ? row.content : row.name)));
  return rows.filter((_, i) => uses[i]).map(conflict);
}

export const cloudflareWildcardConflicts = (rows: CloudflareRecord[]) => rows.map(conflict);

export function cloudflareTxtExists(rows: CloudflareRecord[], value: string) {
  return rows.some((row) => row.type === 'TXT' && txtData(row.content) === value);
}
