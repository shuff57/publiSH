import { notFound } from 'next/navigation';
import { OwnerSignIn, OwnerSites, ownerError } from '@/components/owner/OwnerAdmin';
import type { TrialCard, MadeLink } from '@/components/owner/OwnerAdmin';
import type { OwnerSiteRow, Reach } from '@/lib/publish-owner-sites';
import { blankSite, longDate, messageFor, stageOf, type HostedSite } from '@/lib/trials';
import NotesBoard, { type NotesCard } from '@/components/owner/NotesBoard';
import MarketingBoard, { type MarketingCard } from '@/components/owner/MarketingBoard';
import { NOTES_WHY } from '@/lib/notes-client';
import type { SiteDomain } from '@/lib/custom-domains';
import type { MailLookup, MailRecord, SiteMail } from '@/lib/site-mail';
import type { SiteSearch } from '@/lib/search-console';
import type { SearchView } from '@/components/owner/SearchPanel';

// UX council capture fixture (docs/ux-council.md): the owner board with MADE-UP sites in every state,
// so screenshots never carry a real client. Development only: `OWNER_BOARD_FIXTURE=1 SITE=showcase next dev`.
// Production builds answer 404 here.
export const dynamic = 'force-dynamic';

const NOW = new Date('2026-12-09T17:00:00Z');
// A made-up preview password for the screenshots, built at run time so secret scanners don't read it as a real one.
const FAKE_PASSWORD = ['sample', 'sample', 'sample'].join('-');
const day = (n: number) => new Date(NOW.getTime() + n * 86400000).toISOString();

type Seed = { key: string; name: string; partial: Partial<HostedSite>; reach: Reach; visits?: number | null; password?: string; stageFromBoard?: boolean; tracked?: boolean };

const SEEDS: Seed[] = [
  { key: 'maplemoss', name: 'Maple & Moss Bakery', reach: 'up', stageFromBoard: true, partial: { client: 'Maple & Moss Bakery', status: 'customer', plan: 'shop', setupPaid: true, billing: 'active', stripeCustomerId: 'cus_x', stripeSubscriptionId: 'sub_x' } },
  { key: 'northpine', name: 'North Pine Guitars', reach: 'up', partial: { client: 'North Pine Guitars', status: 'customer', plan: 'site', setupPaid: false, billing: 'past_due', pastDueSince: day(-6), stripeCustomerId: 'cus_y', stripeSubscriptionId: 'sub_y' } },
  { key: 'tidewater', name: 'Tidewater Yoga', reach: 'up', visits: 412, stageFromBoard: true, partial: { client: 'Tidewater Yoga', status: 'trial', trialStartedAt: day(-20), trialEndsAt: day(41), plan: 'site' } },
  { key: 'copperkettle', name: 'Copper Kettle Café', reach: 'up', visits: 88, stageFromBoard: true, partial: { client: 'Copper Kettle Café', status: 'trial', trialStartedAt: day(-57), trialEndsAt: day(4), plan: 'shop' } },
  { key: 'bluefern', name: 'Blue Fern Florist', reach: 'up', stageFromBoard: true, password: FAKE_PASSWORD, partial: { client: 'Blue Fern Florist', status: 'preview' } },
  { key: 'ironleaf', name: 'Ironleaf Barbers', reach: 'down', stageFromBoard: true, partial: { client: 'Ironleaf Barbers', status: 'preview' } },
  { key: 'sunsetridge', name: 'Sunset Ridge Pottery', reach: 'up', partial: { client: 'Sunset Ridge Pottery', status: 'paused', trialStartedAt: day(-75), trialEndsAt: day(-14), pausedAt: day(-14), plan: 'site' } },
  { key: 'oldmill', name: 'Old Mill Books', reach: 'unknown', partial: { client: 'Old Mill Books', status: 'taken_down', pausedAt: day(-40) } },
  { key: 'harborlight', name: 'Harborlight Studio', reach: 'up', tracked: false, partial: {} },
];

/** Made-up own domains (lib/custom-domains.ts): in use, verified, pending with Cloudflare's records; the rest have none. */
const DOMAINS: Record<string, Partial<SiteDomain>> = {
  maplemoss: { hostname: 'www.maplemoss.example', status: 'verified', verifiedAt: day(-30), inUseAt: day(-29) },
  tidewater: { hostname: 'www.tidewater.example', status: 'verified', verifiedAt: day(-1) },
  bluefern: { hostname: 'bluefern.example', status: 'pending', problem: 'custom hostname does not CNAME to this zone.' },
  // Was in use, then its record was removed: the daily check turned it back to pending.
  copperkettle: { hostname: 'www.copperkettle.example', status: 'pending', verifiedAt: day(-40), inUseAt: day(-39), problem: 'custom hostname does not CNAME to this zone.' },
};
/** Made-up mail records, in the shape the setup-call script sends (lib/site-mail.ts). */
const mailRecords = (d: string): MailRecord[] => [
  { type: 'MX', name: d, value: '10 smtp.lefthanddev.com' },
  { type: 'TXT', name: d, value: 'v=spf1 include:_spf.lefthanddev.com -all' },
  { type: 'TXT', name: `rsa-fixture._domainkey.${d}`, value: `v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAfixture${'0'.repeat(120)}IDAQAB` },
  { type: 'TXT', name: `ed-fixture._domainkey.${d}`, value: 'v=DKIM1; k=ed25519; p=fixturefixturefixturefixturefixture0000000=' },
  { type: 'TXT', name: `_dmarc.${d}`, value: 'v=DMARC1; p=quarantine; rua=mailto:postmaster@lefthanddev.com' },
  { type: 'CNAME', name: `autoconfig.${d}`, value: 'smtp.lefthanddev.com' },
  { type: 'CNAME', name: `autodiscover.${d}`, value: 'smtp.lefthanddev.com' },
  { type: 'CNAME', name: `mta-sts.${d}`, value: 'smtp.lefthanddev.com' },
  { type: 'TXT', name: `_mta-sts.${d}`, value: 'v=STSv1; id=20261209' },
  { type: 'TXT', name: `_smtp._tls.${d}`, value: 'v=TLSRPTv1; rua=mailto:postmaster@lefthanddev.com' },
  { type: 'SRV', name: `_imaps._tcp.${d}`, value: '0 1 993 smtp.lefthanddev.com' },
  { type: 'SRV', name: `_submissions._tcp.${d}`, value: '0 1 465 smtp.lefthanddev.com' },
  { type: 'SRV', name: `_jmap._tcp.${d}`, value: '0 1 443 smtp.lefthanddev.com' },
  { type: 'SRV', name: `_caldavs._tcp.${d}`, value: '0 1 443 smtp.lefthanddev.com' },
];
const looked = (o: Partial<MailLookup>): MailLookup => ({ ok: true, at: NOW.toISOString(), mx: [], spf: [], dmarc: [], seen: {}, ...o });
/** Made-up mailboxes: moved here (ticked), held while their mail is at Google, waiting for the script; the rest have none. */
const mailOf = (key: string, scene: string): SiteMail | null => {
  const base = { site: key, moveOkAt: null, stalwartAt: day(-2), checkedAt: NOW.toISOString() };
  if (key === 'maplemoss') {
    const d = 'maplemoss.example';
    const r = mailRecords(d);
    const seen = Object.fromEntries(r.filter((x) => x.type !== 'TXT' || !x.name.startsWith('_dmarc')).map((x) => [`${x.type} ${x.name}`, [x.type === 'TXT' ? x.value.replace(/\s+/g, '') : x.value]]));
    return { ...base, mailDomain: d, records: r, moveOkAt: day(-20), lookup: looked({ mx: ['smtp.lefthanddev.com'], spf: ['v=spf1 include:_spf.lefthanddev.com -all'], seen: { ...seen, [`CNAME mta-sts.${d}`]: [] } }) };
  }
  if (key === 'tidewater') {
    const d = 'tidewater.example';
    return { ...base, mailDomain: d, records: mailRecords(d), lookup: looked({ mx: ['aspmx.l.google.com', 'alt1.aspmx.l.google.com'], spf: ['v=spf1 include:_spf.google.com ~all'], dmarc: ['v=DMARC1; p=none; rua=mailto:dmarc@tidewater.example'] }) };
  }
  // ?scene=mail-first: their mail is at Google and the script hasn't run, so the tick comes first; mail-first-ticked: ticked.
  if (key === 'copperkettle' && scene.startsWith('mail-first'))
    return { ...base, mailDomain: 'copperkettle.example', records: [], stalwartAt: null, moveOkAt: scene === 'mail-first-ticked' ? day(-1) : null, lookup: looked({ mx: ['aspmx.l.google.com'], spf: ['v=spf1 include:_spf.google.com ~all'] }) };
  if (key === 'copperkettle') return { ...base, mailDomain: 'copperkettle.example', records: [], stalwartAt: null, lookup: looked({}) };
  // The website domain was removed: the mailbox stays as it was.
  if (key === 'ironleaf' && scene === 'mail-kept') {
    const d = 'ironleaf.example';
    return { ...base, mailDomain: d, records: mailRecords(d), moveOkAt: day(-5), lookup: looked({ mx: ['smtp.lefthanddev.com'] }) };
  }
  return null;
};
const domainOf = (key: string): SiteDomain | null => {
  const d = DOMAINS[key];
  if (!d?.hostname) return null;
  return {
    site: key,
    hostname: d.hostname,
    cfId: 'cf-fixture',
    status: d.status ?? 'pending',
    records: [
      { type: 'CNAME', name: d.hostname, value: 'sites.lefthanddev.com' },
      { type: 'TXT', name: `_cf-custom-hostname.${d.hostname}`, value: '5a1c0f7e-0000-4000-8000-fixture00001' },
    ],
    problem: d.problem ?? '',
    verifiedAt: d.verifiedAt ?? null,
    inUseAt: d.inUseAt ?? null,
    checkedAt: NOW.toISOString(),
  };
};

/**
 * Google Search Console on the Own domain fold (?scene=search, search-nokey without publiSH's Google key): a confirmed
 * client with an owner Google won't let us take off, an unconfirmed address with one unsure, an owners read Google
 * refused (Forget, Release anyway), a site not open to search with a client still on it, and one with no record yet.
 * Every address is made up.
 */
const SEARCH_TOKEN = 'google-site-verification=fixtureFixtureFixture_0123456789';
function searchOf(key: string, scene: string, open: boolean): SearchView | undefined {
  if (!scene.startsWith('search')) return undefined;
  const ready = scene !== 'search-nokey';
  const property = key === 'maplemoss' ? 'maplemoss.example' : `${key}.lefthanddev.com`;
  const base: SiteSearch = {
    site: key, property, token: SEARCH_TOKEN, tokenAt: day(-9), txtSeenAt: day(-8), verifiedAt: day(-8), addedAt: day(-8), sitemapAt: day(-8), error: '', checkedAt: day(-1),
    resourceId: `dns://${property}`, clientGoogle: '', ownerAt: null, clientWasOwner: false, ownerUnsure: '', ownerVersion: 4, ownerHistory: '', ownerError: '',
    ownerPutAt: day(-2), ownerReadAt: day(-2), ownerBaseline: ['search-robot@fixture.iam.gserviceaccount.com'], ownerStuck: '',
  };
  const rows: Record<string, SiteSearch | null> = {
    maplemoss: { ...base, clientGoogle: 'owner.maple@gmail.example', ownerAt: day(-7), ownerHistory: 'owner.maple@gmail.example', ownerStuck: 'helper.maple@gmail.example' },
    tidewater: { ...base, clientGoogle: 'tide.yoga@gmail.example', ownerUnsure: 'old.tide@gmail.example', ownerHistory: 'old.tide@gmail.example' },
    copperkettle: { ...base, clientGoogle: 'kettle.cafe@gmail.example', ownerAt: day(-5), ownerHistory: 'kettle.cafe@gmail.example', ownerError: 'search_not_ours' },
    ironleaf: { ...base, clientGoogle: 'iron.leaf@gmail.example', ownerAt: day(-6), ownerHistory: 'iron.leaf@gmail.example' },
    bluefern: null,
  };
  if (!(key in rows)) return undefined;
  return { row: rows[key], property, open, ready };
}

function build(scene: string) {
  // After a stage change the route comes back with ?saved=<site>: these scenes show the site in its new stage.
  const after: Record<string, Partial<HostedSite>> = {
    started: { status: 'trial', trialStartedAt: NOW.toISOString(), trialEndsAt: day(61) },
    live: { status: 'customer', plan: 'site' },
    // The setup-fee note with Stripe on: its amount and Create setup invoice sit under the note.
    setup: { status: 'customer', plan: 'site' },
  };
  const changed = scene === 'started' ? 'bluefern' : scene === 'live' || scene === 'setup' ? 'tidewater' : '';
  const seeds = scene === 'empty' ? [] : SEEDS.map((x) => (x.key === changed ? { ...x, partial: { ...x.partial, ...after[scene] } } : x));
  const rows: OwnerSiteRow[] = seeds.map((s) => ({ key: s.key, name: s.name, url: `https://${s.key}.lefthanddev.com`, open: 'handoff', staging: false }));
  const reach = seeds.map((s) => s.reach);
  const made: MadeLink | undefined = scene === 'made' ? { url: 'https://invoice.stripe.com/i/acct_test/test_example', site: 'northpine', kind: 'setup_invoice' } : undefined;
  const cards: TrialCard[] = seeds.map((seed) => {
    const s: HostedSite = { ...blankSite(seed.key), ...seed.partial };
    // "Mark as sent" just pressed on Copper Kettle's last reminder: saved as the route would (lib/trials.ts markSent).
    if (scene === 'sent' && seed.key === 'copperkettle') Object.assign(s, { messageSentAt: NOW.toISOString(), messageSentKind: stageOf(s, NOW).sentKey ?? '' });
    const tracked = seed.tracked !== false;
    const stage = stageOf(s, NOW);
    const base = `https://${seed.key}.lefthanddev.com`;
    const email = s.editorEmail || `editor@${seed.key}.example`;
    const input = { siteName: s.client || seed.name, url: base, editorUrl: `${base}/admin`, email, endsAt: s.trialEndsAt, plan: s.plan, pastDueSince: s.pastDueSince };
    const message = tracked && stage.message ? messageFor(stage.message, input).replace('[password]', seed.password ?? '[password]') : null;
    return {
      key: seed.key,
      name: seed.name,
      url: base,
      editorUrl: `${base}/admin`,
      site: s,
      tracked,
      visits: s.status === 'trial' ? seed.visits ?? null : undefined,
      stage,
      message,
      password: seed.password,
      stageFromBoard: seed.stageFromBoard,
      domain: seed.stageFromBoard ? domainOf(seed.key) : undefined,
      domainReady: scene !== 'domain-off',
      mail: seed.stageFromBoard ? mailOf(seed.key, scene) : undefined,
      search: seed.stageFromBoard ? searchOf(seed.key, scene, s.status === 'trial' || s.status === 'customer') : undefined,
      messageTitle: { invite: 'Message to send', reminder: 'Reminder to send', ended: 'Trial-ended note to send', setup: 'Setup-fee note to send', payment: 'Payment reminder to send' }[stage.message ?? 'invite'],
      endsOn: s.trialEndsAt ? longDate(s.trialEndsAt) : '',
      email,
    };
  });
  return { rows, reach, cards, made };
}

export default async function BoardFixture({ searchParams }: { searchParams?: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV !== 'development' || process.env.OWNER_BOARD_FIXTURE !== '1') notFound();
  const q = (await searchParams) ?? {};
  const scene = q.scene ?? 'board';
  if (scene === 'signin') return <OwnerSignIn error={null} ready />;
  if (scene === 'signin-error') return <OwnerSignIn error={ownerError('not_owner')} ready />;
  if (scene === 'notes' || scene === 'notes-done' || scene === 'notes-empty') return <NotesFixture scene={scene} />;
  if (scene.startsWith('marketing')) return <MarketingFixture scene={scene} />;
  const { rows, reach, cards, made } = build(scene);
  const owner = { email: 'owner@example.com', name: 'Sam Owner', exp: 0 } as never;
  const error = scene === 'error' ? `${ownerError('billing_failed')} Stripe said: “Your card was declined.” Try again; if a card was declined, ask the client for another one.` : scene === 'amount-error' ? ownerError('billing_amount') : scene === 'trial-failed' ? ownerError('trial_failed') : scene === 'domain-error' ? ownerError('domain_own') : scene === 'mail-error' ? ownerError('mail_not_parent') : null;
  const stripe = scene === 'made' || scene === 'stripe' || scene === 'error' || scene === 'amount-error' || scene === 'setup' ? 'test' : null;
  return <OwnerSites owner={owner} rows={rows} reach={reach} error={error} errorSite={scene === 'error' || scene === 'amount-error' ? 'northpine' : scene === 'trial-failed' ? 'tidewater' : scene === 'domain-error' ? 'ironleaf' : scene === 'mail-error' ? 'bluefern' : undefined} did={scene === 'started' ? 'start' : scene === 'live' || scene === 'trial-failed' ? 'customer' : scene === 'saved' ? 'save' : scene === 'sent' ? 'sent' : scene === 'domain-error' ? 'domain_add' : scene === 'mail-error' ? 'mail_save' : undefined} typedAmount={scene === 'amount-error' ? 'two fifty' : undefined} cards={cards} saved={scene === 'saved' ? 'tidewater' : scene === 'started' ? 'bluefern' : scene === 'live' ? 'tidewater' : scene === 'sent' ? 'copperkettle' : undefined} stripe={stripe} made={made} />;
}

// The Notes tab (components/owner/NotesBoard.tsx) with made-up previews and notes: ?scene=notes, notes-done (just
// marked one done), notes-empty (no previews).
function NotesFixture({ scene }: { scene: string }) {
  const at = (h: number) => new Date(NOW.getTime() - h * 3600000).toISOString().replace('T', ' ').slice(0, 19);
  const note = (id: number, path: string, place: string, body: string, screen: 'phone' | 'desktop', h: number, doneH?: number) => ({ id, path, place, anchor: '', screen, body, author: 'bluefern@preview.lefthanddev.com', createdAt: at(h), doneAt: doneH === undefined ? null : at(doneH) });
  const done = scene === 'notes-done';
  const cards: NotesCard[] =
    scene === 'notes-empty'
      ? []
      : [
          {
            key: 'bluefern',
            name: 'Blue Fern Florist',
            url: 'https://bluefern.lefthanddev.com',
            notes: {
              ok: true,
              notes: [
                note(3, '/', 'Photo “Peonies in a jar” in “Fresh flowers, every Friday”', 'Wrong photo. Use the one with the white tulips, it is in the folder I sent.', 'phone', 30),
                note(5, '/', 'Heading “Fresh flowers, every Friday”', 'Make this bigger on phones, and say Thursday, not Friday.', 'phone', 20, done ? 0 : undefined),
                note(7, '/menu', 'The whole page', 'Can the prices go on the right?', 'desktop', 4),
                note(2, '/', 'Button “Order now” in “Fresh flowers, every Friday”', 'Change to “Order a bunch”.', 'desktop', 50, 26),
              ].sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt)),
            },
          },
          { key: 'ironleaf', name: 'Ironleaf Barbers', url: 'https://ironleaf.lefthanddev.com', notes: { ok: false, why: NOTES_WHY.unreachable } },
          { key: 'quietbay', name: 'Quiet Bay Books', url: 'https://quietbay.lefthanddev.com', notes: { ok: true, notes: [] } },
        ];
  return <NotesBoard owner={{ email: 'owner@example.com', name: 'Sam Owner', exp: 0 } as never} cards={cards} saved={done ? 'bluefern' : undefined} did={done ? 'done' : undefined} error={null} notesOff={false} />;
}

// The Marketing tab (components/owner/MarketingBoard.tsx) with made-up clients: ?scene=marketing, marketing-minutes
// (a row just added, its fold open; Site setup over its price), marketing-rate (a rate refused), marketing-norate (no rate
// saved: the $35 basis), marketing-billing (add-on billing: one billed and one removed in Stripe on a yearly plan, one free in
// a trial; lib/billing-addons.ts).
function MarketingFixture({ scene }: { scene: string }) {
  const numbers = (total: number) => ({ month: '2026-11', visits: { total, pages: [{ path: '/', views: Math.round(total * 0.6) }, { path: '/menu', views: Math.round(total * 0.2) }], sites: [{ name: 'google', visits: 31 }, { name: 'instagram.com', visits: 12 }], campaigns: [] }, newContacts: 6, signups: 3, orders: { count: 14, revenue: 612.5 }, bookings: { count: 0, seats: 0 }, reviews: { count: 4, average: 4.8, asked: 9 } });
  const base = { reportEmail: '', notes: '', sentAt: null, error: null, reportOn: true, hashtag: false, newsletters: false, ownMail: false, seo: false, seoCompetitor: '', seoLatest: null, mailCap: null };
  const cards: MarketingCard[] = [
    {
      ...base,
      key: 'maplemoss',
      name: 'Maple & Moss Bakery',
      url: 'https://maplemoss.lefthanddev.com',
      stage: 'live',
      live: true,
      editorEmail: 'hello@maplemoss.example',
      hashtag: true,
      sentAt: '2026-12-01 12:41:00',
      report: {
        ok: true,
        report: {
          ...numbers(412),
          todo: { month: '2026-12', reportOff: false, items: [{ id: 'reviews', done: true, count: 2 }, { id: 'checks', done: true, count: 0 }, { id: 'gposts', done: false, count: 2 }, { id: 'greplies', done: true }, { id: 'hashtag', done: false }] },
        },
      },
      minutes: [
        { id: 3, key: 'maplemoss', day: '2026-12-08', part: 'help', minutes: 20, note: 'Adding the holiday hours' },
        { id: 5, key: 'maplemoss', day: '2026-11-18', part: 'google', minutes: 20, note: 'Google profile and review link' },
        { id: 1, key: 'maplemoss', day: '2026-11-18', part: 'site', minutes: 95, note: 'Setup call: pages and photos' },
      ],
    },
    {
      ...base,
      key: 'northpine',
      name: 'North Pine Guitars',
      url: 'https://northpine.lefthanddev.com',
      stage: 'live',
      live: true,
      editorEmail: 'shop@northpine.example',
      newsletters: true,
      seo: true,
      // A rankings domain that differs from the site's own domain in use: the card says so (made-up domains).
      seoDomain: 'northpine-old.example',
      seoOwnDomain: 'northpine.example',
      billing: {
        interval: 'year',
        hosting: 190,
        total: 220,
        canBill: true,
        lines: [
          { addon: 'newsletters', name: 'Email newsletters', price: 30, state: 'billed' },
          { addon: 'seo', name: 'SEO tracking', price: 50, state: 'held' },
        ],
      },
      report: { ok: true, report: { ...numbers(188), todo: { month: '2026-12', reportOff: true, items: [{ id: 'reviews', done: true, count: 0 }, { id: 'checks', done: true, count: 0 }, { id: 'gposts', done: true, count: 4 }, { id: 'greplies', done: true }, { id: 'email', done: true }] } } },
      minutes: [{ id: 2, key: 'northpine', day: '2026-11-25', part: 'shop', minutes: 50, note: '' }],
    },
    { ...base, key: 'harborlight', name: 'Harborlight Studio', url: 'https://harborlight.lefthanddev.com', stage: 'live', live: true, editorEmail: 'studio@harborlight.example', reportOn: false, report: { ok: false, why: 'The site refused (its REPORT_KEY may not be set yet).' }, minutes: [] },
    { ...base, key: 'tidewater', name: 'Tidewater Yoga', url: 'https://tidewater.lefthanddev.com', stage: 'trial', live: false, editorEmail: '', newsletters: true, billing: { interval: null, hosting: null, total: null, canBill: false, lines: [{ addon: 'newsletters', name: 'Email newsletters', price: 3, state: 'free' }] }, report: null, minutes: [{ id: 4, key: 'tidewater', day: '2026-12-09', part: 'hashtag', minutes: 40, note: 'haSHtag setup' }] },
    { ...base, key: 'bluefern', name: 'Blue Fern Florist', url: 'https://bluefern.lefthanddev.com', stage: 'preview', live: false, editorEmail: '', report: null, minutes: [] },
  ];
  const saved = scene === 'marketing-minutes' ? 'maplemoss' : scene === 'marketing-billing' ? 'northpine' : undefined;
  return (
    <MarketingBoard
      owner={{ email: 'owner@example.com', name: 'Sam Owner', exp: 0 } as never}
      lastMonth="2026-11"
      today="2026-12-10"
      rateCents={scene === 'marketing-norate' ? 3500 : 4000}
      cards={cards}
      saved={saved}
      did={scene === 'marketing-billing' ? 'bill' : saved ? 'minutes' : undefined}
      error={scene === 'marketing-rate' ? 'That isn’t an hourly rate yet: type dollars, like 40 or 42.50. Nothing was saved.' : null}
      rateError={scene === 'marketing-rate'}
      typedRate={scene === 'marketing-rate' ? 'forty an hour' : undefined}
      reportsOff={false}
      billedSites={scene === 'marketing-billing' ? 2 : 0}
    />
  );
}
