/** Official provider instructions used by the manual connector. NS suffixes describe DNS hosting, not registration. */
export type DomainProviderGuide = {
  name: string;
  menus: string;
  records: string;
  host?: string;
  target?: string;
  forwarding: string;
  forwardingHelp: string;
  /** Sending www to a connected bare domain, where publiSH connects the bare domain itself. */
  wwwForwarding?: string;
  wwwForwardingHelp?: string;
};

export const domainProviders = {
  godaddy: {
    name: 'GoDaddy',
    menus: 'Domain Portfolio → your domain → DNS → Add New Record',
    records: 'https://www.godaddy.com/help/manage-dns-records-680',
    target: 'Value',
    forwarding: 'In DNS → Forwarding, choose Add Forwarding under Domain and enter the destination. Choose a redirect without masking.',
    forwardingHelp: 'https://www.godaddy.com/help/forward-my-godaddy-domain-12123',
  },
  cloudflare: {
    name: 'Cloudflare',
    menus: 'Your domain → DNS → Records → Add record',
    records: 'https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/',
    target: 'Content',
    forwarding: 'In Rules, add a redirect for the bare address. Follow the guide and make sure the bare address has a proxied record.',
    forwardingHelp: 'https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-root-to-www/',
    wwwForwarding: 'In DNS → Records, add an AAAA record with name www and content 100::, set to Proxied (orange cloud). Then in Rules, create a redirect rule for https://www.* that goes to https://${1}, with status 301 and Preserve query string on.',
    wwwForwardingHelp: 'https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-www-to-root/',
  },
  namecheap: {
    name: 'Namecheap',
    menus: 'Domain List → Manage → Advanced DNS → Host Records → Add New Record',
    records: 'https://www.namecheap.com/support/knowledgebase/article.aspx/434/2237/how-do-i-set-up-host-records-for-a-domain/',
    host: 'Host',
    target: 'Value',
    forwarding: 'In Advanced DNS → Host Records, add an unmasked URL Redirect Record with Host @ and enter the destination. Check that your bare address works over HTTPS.',
    forwardingHelp: 'https://www.namecheap.com/support/knowledgebase/article.aspx/385/2237/how-to-set-up-a-url-redirect-for-a-domain/',
  },
  squarespace: {
    name: 'Squarespace',
    menus: 'Domains → your domain → DNS → DNS Settings → Custom Records → Add record',
    records: 'https://support.squarespace.com/hc/en-us/articles/31119879125645-DNS-records-for-web-hosting',
    target: 'Data',
    forwarding: 'Under Domain Forwarding Rules, add a rule for @ and enter the destination.',
    forwardingHelp: 'https://support.squarespace.com/hc/en-us/articles/215744668-Point-a-Squarespace-domain-to-another-site',
  },
  ionos: {
    name: 'IONOS',
    menus: 'Domains & SSL → your domain → DNS → Add record. Use Manage Subdomains to find the settings for an existing subdomain.',
    records: 'https://www.ionos.com/help/domains/general-information-about-dns-settings/managing-dns-settings-in-control-center/',
    forwarding: 'Under Details → Adjust Destination, choose Domain Forwarding and HTTP Redirect. Use the destination below. Leave “Domain forwarding for the www” off.',
    forwardingHelp: 'https://www.ionos.com/help/domains/forwarding-a-domain/forwarding-a-domain-to-a-different-domain/',
  },
} satisfies Record<string, DomainProviderGuide>;

export type DomainProvider = keyof typeof domainProviders;

export function identifyDnsProvider(nameservers: string[]): DomainProvider | undefined {
  const suffixes: [RegExp, DomainProvider][] = [
    [/\.domaincontrol\.com$/, 'godaddy'],
    [/\.ns\.cloudflare\.com$/, 'cloudflare'],
    [/\.registrar-servers\.com$/, 'namecheap'],
    [/\.squarespacedns\.com$/, 'squarespace'],
    [/\.ui-dns\.(biz|com|de|org)$/, 'ionos'],
  ];
  const providers = nameservers.map((name) => suffixes.find(([pattern]) => pattern.test(name.toLowerCase().replace(/\.$/, '')))?.[1]);
  return providers.every((provider) => provider === providers[0]) ? providers[0] : undefined;
}
