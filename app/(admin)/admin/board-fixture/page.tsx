import { notFound } from 'next/navigation';
import { OwnerSignIn, OwnerSites, ownerError } from '@/components/owner/OwnerAdmin';
import type { TrialCard, MadeLink } from '@/components/owner/OwnerAdmin';
import type { OwnerSiteRow, Reach } from '@/lib/publish-owner-sites';
import { blankSite, longDate, messageFor, stageOf, type HostedSite } from '@/lib/trials';
import NotesBoard, { type NotesCard } from '@/components/owner/NotesBoard';
import { NOTES_WHY } from '@/lib/notes-client';
import type { SiteDomain } from '@/lib/custom-domains';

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
  const { rows, reach, cards, made } = build(scene);
  const owner = { email: 'owner@example.com', name: 'Sam Owner', exp: 0 } as never;
  const error = scene === 'error' ? `${ownerError('billing_failed')} Stripe said: “Your card was declined.” Try again; if a card was declined, ask the client for another one.` : scene === 'amount-error' ? ownerError('billing_amount') : scene === 'trial-failed' ? ownerError('trial_failed') : scene === 'domain-error' ? ownerError('domain_own') : null;
  const stripe = scene === 'made' || scene === 'stripe' || scene === 'error' || scene === 'amount-error' || scene === 'setup' ? 'test' : null;
  return <OwnerSites owner={owner} rows={rows} reach={reach} error={error} errorSite={scene === 'error' || scene === 'amount-error' ? 'northpine' : scene === 'trial-failed' ? 'tidewater' : scene === 'domain-error' ? 'ironleaf' : undefined} did={scene === 'started' ? 'start' : scene === 'live' || scene === 'trial-failed' ? 'customer' : scene === 'saved' ? 'save' : scene === 'sent' ? 'sent' : scene === 'domain-error' ? 'domain_add' : undefined} typedAmount={scene === 'amount-error' ? 'two fifty' : undefined} cards={cards} saved={scene === 'saved' ? 'tidewater' : scene === 'started' ? 'bluefern' : scene === 'live' ? 'tidewater' : scene === 'sent' ? 'copperkettle' : undefined} stripe={stripe} made={made} />;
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
