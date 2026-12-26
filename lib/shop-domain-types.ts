import type { DnsRecord } from './custom-domains';
import type { DomainProvider } from './shop-domain-providers';

export const DOMAIN_CONNECT_RETURN = '/api/publish/domain-connect/return';

export type DomainRecordState = 'found' | 'missing' | 'unknown';

export const domainApexMessage = (hostname: string) =>
  `This is the main address in its own DNS settings. Use www.${hostname} instead, or ask publiSH for help.`;

export type DomainDns = {
  provider?: DomainProvider;
  zone?: string;
  records: (DnsRecord & { state: DomainRecordState })[];
  conflicts: { name: string; type: 'A' | 'AAAA' | 'CNAME'; value: string }[];
  /** Public records that send email or file transfer to a bare domain's own address, as "MX example.com → example.com". */
  mail?: string[];
};

export type DomainView = {
  enabled: boolean;
  cloudflareCleanup?: CloudflareCleanup;
  domain?: {
    hostname: string;
    phase: 'proof' | 'securing' | 'ready' | 'connected' | 'removing';
    bare?: string;
    /** The address is a bare domain, so www in front of it is a different address. */
    apex?: boolean;
    dns?: DomainDns;
    emailOnConnect?: boolean;
    proof?: string;
    domainConnectAvailable?: boolean;
    records: DnsRecord[];
    problem?: string;
    cloudflare?: boolean;
    /** The sign-in added the records moments ago and public DNS may not show them yet. */
    cloudflareAdded?: boolean;
    cloudflareCleanup?: CloudflareCleanup;
  };
};
export type CloudflareCleanup = { id: string; comment: string; records: DnsRecord[] };
/** A record at the customer's Cloudflare that stops the automatic setup. Any type, so not one of `DomainDns.conflicts`. */
export type CloudflareConflict = { name: string; type: string; value: string };
export type DomainReply = {
  view?: DomainView;
  error?: string;
  /** The form the Domain page submits to start the Cloudflare sign-in. */
  cloudflareAuthorization?: { action: string; ticket: string };
  cloudflareConflicts?: CloudflareConflict[];
  retryCloudflare?: boolean;
  /** Domain Connect: the provider that can apply the records, and the signed link once asked for. */
  connect?: { provider: string; url?: string };
};
