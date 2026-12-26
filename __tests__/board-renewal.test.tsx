// The owner board's third batch (2026-12-18, docs/ux-council.md locks kept): the Own domain box takes whatever the owner
// pastes and says what it will set up (one reader, lib/site-domain.ts readDomainInput, for the box and the route), and
// a live, trial or paused card says where its money stands and when it was last checked, only from what the board
// already has. Every site and domain here is made up; Cloudflare is a stub.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import type { HostedSite } from '@/lib/trials';
import type { SiteDomain } from '@/lib/custom-domains';
import type { OwnerSiteRow } from '@/lib/publish-owner-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/publish-owner', async (orig) => ({
  ...(await orig<typeof import('@/lib/publish-owner')>()),
  currentOwner: async () => ({ email: 'owner@lefthanddev.com', exp: 9e9 }),
}));

const { setSiteKey } = await import('@/lib/site');
const { readDomainInput, domainHint, cleanDomain } = await import('@/lib/site-domain');
const { readHostname } = await import('@/lib/custom-domains');
const route = await import('@/app/api/publish/owner/domain/route');
const { OwnerSites, accountLine, checkedLine, agoFine } = await import('@/components/owner/OwnerAdmin');
const DomainField = (await import('@/components/owner/DomainField')).default;
const { stageOf } = await import('@/lib/trials');

const NOW = new Date('2026-12-18T12:00:00Z');
const KEY = 'tryout-r1';
const BOARD = 'https://publish.lefthanddev.com';
const ZONE = 'a'.repeat(32);

/** What the owner might paste, and the host it must come out as. */
const READS: [string, string][] = [
  ['https://www.Example.com/shop?x=1', 'www.example.com'],
  ['www.example.com', 'www.example.com'],
  ['example.com/', 'example.com'],
  ['  Example.COM ', 'example.com'],
  ['www.example.com.', 'www.example.com'],
  ['example.com:8080', 'example.com'],
  ['http://www.example.com:443/about#team', 'www.example.com'],
  ['"www.example.com"', 'www.example.com'],
  ['<https://www.example.com/>', 'www.example.com'],
  ['www.example.com,', 'www.example.com'],
  ['shop.example.co.uk', 'shop.example.co.uk'],
  // Punycode/IDN as today: a name in another script becomes its xn-- form.
  ['www.bücher.example', 'www.xn--bcher-kva.example'],
  ['www.xn--bcher-kva.example', 'www.xn--bcher-kva.example'],
];
/** What it must refuse, with the reason the box gives. */
const REFUSED: [string, string, 'domain_bad' | 'domain_own'][] = [
  ['jane@example.com', 'email', 'domain_bad'],
  ['mailto:jane@example.com', 'email', 'domain_bad'],
  ['our new site is www.example.com', 'spaces', 'domain_bad'],
  ['www example.com', 'spaces', 'domain_bad'],
  ['192.168.1.1', 'ip', 'domain_bad'],
  ['http://10.0.0.1:8080/', 'ip', 'domain_bad'],
  ['[::1]', 'ip', 'domain_bad'],
  ['localhost', 'local', 'domain_bad'],
  ['http://localhost:3000', 'local', 'domain_bad'],
  ['example', 'not_domain', 'domain_bad'],
  ['*.example.com', 'not_domain', 'domain_bad'],
  ['www.lefthanddev.com', 'own', 'domain_own'],
  ['   ', 'empty', 'domain_bad'],
];

describe('the Own domain box reads what people paste', () => {
  it('reads each pasted form as the bare host', () => {
    for (const [typed, host] of READS) expect(readDomainInput(typed), typed).toEqual({ host });
  });

  it('refuses what is not a client’s web address, saying why', () => {
    for (const [typed, why, refused] of REFUSED) expect(readDomainInput(typed), typed).toMatchObject({ refused, why });
  });

  it('an email is never taken as the domain (it may be gmail.com); its domain is only suggested', () => {
    expect(readDomainInput('jane@example.com')).toEqual({ refused: 'domain_bad', why: 'email', suggest: 'example.com' });
    expect(domainHint('jane@example.com')).toEqual({ text: 'That’s an email address. If their website is at example.com, type that (or www.example.com).', bad: true });
  });

  it('agrees with lib/custom-domains.ts readHostname on everything it accepts', () => {
    for (const [typed, host] of READS) expect(readHostname(host), typed).toEqual({ host });
  });

  it('says what will be set up only when that differs from the box, and plainly when it is not an address', () => {
    expect(domainHint('')).toEqual({ text: '', bad: false });
    expect(domainHint('www.example.com')).toEqual({ text: '', bad: false });
    expect(domainHint('https://www.Example.com/shop?x=1')).toEqual({ text: 'We’ll set up www.example.com.', bad: false });
    expect(domainHint('  Example.COM ')).toEqual({ text: 'We’ll set up example.com.', bad: false });
    expect(domainHint('example')).toEqual({ text: 'That doesn’t look like a web address. Write it like www.example.com or example.com.', bad: true });
    expect(domainHint('our new site is www.example.com').text).toMatch(/^That doesn’t look like a web address: it has spaces in it\./);
    expect(domainHint('192.168.1.1').text).toMatch(/IP address/);
    expect(domainHint('localhost').text).toMatch(/localhost/);
    expect(domainHint('www.lefthanddev.com').text).toMatch(/our own addresses/);
  });

  it('cleanDomain stays strict: a site’s Worker only trusts an already clean host', () => {
    expect(cleanDomain('www.example.com')).toBe('www.example.com');
    for (const v of ['https://www.example.com', 'WWW.example.com', ' www.example.com', 'www.example.com.']) expect(cleanDomain(v), v).toBeNull();
  });

  it('the box keeps its name, placeholder and disabled state, with an empty hint until something is typed', () => {
    const on = renderToStaticMarkup(<DomainField label="Their domain" disabled={false} />);
    const input = on.match(/<input[^>]*>/)?.[0] ?? '';
    for (const a of ['name="hostname"', 'placeholder="www.example.com"', 'required=""']) expect(input).toContain(a);
    expect(on).not.toContain('disabled=""');
    expect(on).toContain('data-part="domain-hint"');
    expect(renderToStaticMarkup(<DomainField label="Their domain" disabled />)).toMatch(/<input[^>]*disabled=""/);
  });
});

describe('the route sets up exactly what the box showed', () => {
  const migrated = () => {
    const db = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
    return db;
  };
  const asked: string[] = [];
  beforeEach(() => {
    sqlite = migrated();
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', 'preview')").run(KEY);
    setSiteKey('showcase');
    process.env.CF_ZONE_ID = ZONE;
    process.env.CF_CUSTOM_HOSTNAMES_TOKEN = 'cf-test-token';
    asked.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const host = JSON.parse(String(init?.body ?? '{}')).hostname as string;
      asked.push(host);
      return new Response(JSON.stringify({ success: true, result: { id: 'cf-1', hostname: host, status: 'pending', ssl: { status: 'pending_validation', validation_records: [] } } }), { headers: { 'content-type': 'application/json' } });
    }));
  });
  afterEach(() => {
    setSiteKey(undefined);
    delete process.env.CF_ZONE_ID;
    delete process.env.CF_CUSTOM_HOSTNAMES_TOKEN;
    vi.unstubAllGlobals();
  });
  const add = (hostname: string) =>
    route.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers: { origin: BOARD }, body: new URLSearchParams({ site: KEY, action: 'add', hostname }) }));
  const stored = () => (sqlite.prepare('SELECT hostname FROM site_domains WHERE site = ?').all(KEY) as { hostname: string }[])[0]?.hostname;

  it('each pasted form: the stored host is the one the box previewed', async () => {
    for (const [typed] of READS) {
      sqlite.exec('DELETE FROM site_domains');
      const res = await add(typed);
      const shown = readDomainInput(typed);
      expect('host' in shown && shown.host, typed).toBe(stored());
      expect(res.headers.get('location'), typed).toContain(`saved=${KEY}`);
      expect(asked.at(-1), typed).toBe(stored());
    }
  });

  it('each refused input: the same refusal, nothing stored, Cloudflare never asked', async () => {
    for (const [typed, , refused] of REFUSED) {
      const res = await add(typed);
      expect(res.headers.get('location'), typed).toContain(`error=${refused}`);
      expect(stored(), typed).toBeUndefined();
    }
    expect(asked).toEqual([]);
  });
});

describe('a live card says where its money stands and when it was looked at', () => {
  const ledger = (o: Partial<HostedSite> = {}): HostedSite => ({
    key: 'aa', client: 'Client aa', editorEmail: '', status: 'customer', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
    stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
    ...o,
  } as HostedSite);
  const card = (o: Partial<HostedSite> = {}, domain?: SiteDomain | null) => {
    const site = ledger(o);
    return { key: 'aa', name: 'aa', url: 'https://aa.lefthanddev.com', editorUrl: '', site, tracked: true, stage: stageOf(site, NOW), message: null, messageTitle: '', endsOn: '', email: 'aa@x.test', stageFromBoard: true, domainReady: true, domain };
  };
  const row: OwnerSiteRow = { key: 'aa', name: 'aa', url: 'https://aa.lefthanddev.com', open: 'handoff', staging: false };
  const board = (c: ReturnType<typeof card>) =>
    renderToStaticMarkup(<OwnerSites owner={{ email: 'owner@example.com', name: 'Owner' } as never} rows={[row]} reach={['up']} error={null} cards={[c]} now={NOW} />);
  const domain = (o: Partial<SiteDomain> = {}): SiteDomain => ({ site: 'aa', hostname: 'www.example.com', cfId: 'cf-1', status: 'verified', records: [], problem: '', verifiedAt: '2026-12-01T00:00:00Z', inUseAt: '2026-12-01T00:00:00Z', checkedAt: '2026-12-18T09:00:00Z', ...o });

  it('a paid-up customer: plan, paid up and Stripe’s last update; never a made-up renewal date or interval', () => {
    const line = accountLine(card({ plan: 'shop', setupPaid: true, billing: 'active', stripeSubscriptionId: 'sub_1', billingEventAt: '2026-12-12T08:00:00Z' }));
    expect(line).toBe('Shop plan, subscription paid up (Stripe’s last update December 12, 2026)');
    expect(line).not.toMatch(/renew|monthly|yearly|a month/i);
  });

  it('every other state says only what the ledger holds', () => {
    expect(accountLine(card())).toBe('Plan not set up yet');
    expect(accountLine(card({ plan: 'site' }))).toBe('Site plan, no subscription yet');
    expect(accountLine(card({ plan: 'site', billing: 'past_due', pastDueSince: '2026-12-15T00:00:00Z' }))).toBe('Site plan, payment failed on December 15, 2026');
    expect(accountLine(card({ plan: 'site', billing: 'canceled', billingEventAt: '2026-12-10T00:00:00Z' }))).toBe('Site plan, subscription cancelled December 10, 2026');
    expect(accountLine(card({ status: 'trial', plan: 'shop', trialStartedAt: '2026-12-01T00:00:00Z', trialEndsAt: '2027-02-01T00:00:00Z' }))).toBe('Shop plan chosen, no subscription yet');
    expect(accountLine(card({ status: 'paused', plan: 'site', pausedAt: '2026-12-11T00:00:00Z' }))).toBe('Paused since December 11, 2026. Site plan, no subscription yet');
    expect(accountLine(card({ status: 'preview' }))).toBeNull();
    expect(accountLine(card({ status: 'taken_down' }))).toBeNull();
  });

  it('checked: the site’s answer is from this page load; a domain says when Cloudflare was last asked', () => {
    expect(checkedLine(card({}, null), 'up', NOW)).toBe('Site answered just now');
    expect(checkedLine(card({}, null), 'unknown', NOW)).toBe('Couldn’t reach the site just now');
    expect(checkedLine(card({}, domain()), 'down', NOW)).toBe('Site didn’t answer just now; www.example.com checked 3 hours ago');
    expect(agoFine('2026-12-18T11:57:00Z', NOW)).toBe('3 minutes ago');
    expect(agoFine('2026-12-18T11:59:40Z', NOW)).toBe('just now');
    expect(agoFine('2026-12-16T11:00:00Z', NOW)).toBe('2 days ago');
  });

  it('shows on a live card as two quiet facts, adding no button, no filled button and no colour', () => {
    const c = card({ plan: 'shop', setupPaid: true, billing: 'active', stripeSubscriptionId: 'sub_1', billingEventAt: '2026-12-12T08:00:00Z' }, domain());
    const html = board(c);
    const without = board({ ...c, site: { ...c.site, status: 'preview' } });
    expect(html).toContain('<dt>Account</dt><dd data-part="account">Shop plan, subscription paid up (Stripe’s last update December 12, 2026)</dd>');
    expect(html).toContain('<dt>Checked</dt><dd data-part="checked">Site answered just now; www.example.com checked 3 hours ago</dd>');
    expect(without).not.toContain('data-part="account"');
    // Plain text in the card's existing facts list: no class, no colour, no button inside.
    expect(html.match(/<dd data-part="(account|checked)"[^>]*>[^<]*<\/dd>/g)).toHaveLength(2);
  });
});

describe('the domain fold has one visible label', () => {
  it('heads the fold "Website address" and keeps the box\'s own name for screen readers only', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('components/owner/OwnerAdmin.tsx', 'utf8');
    expect(src).toContain('<h4 className={styles.subTitle}>Website address</h4>');
    expect(src).toMatch(/<DomainField label=\{`\$\{possessive\(name\)\} domain`\}[^>]*labelClass="sr-only"/);
    const out = renderToStaticMarkup(<DomainField label="Juniper’s domain" disabled={false} labelClass="sr-only" />);
    expect(out).toContain('<span class="sr-only">Juniper’s domain</span>');
  });
});
