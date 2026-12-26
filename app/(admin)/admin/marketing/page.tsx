import { reportRuntimeEnv } from '@/lib/report-runtime';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import MarketingBoard, { type MarketingCard } from '@/components/owner/MarketingBoard';
import { currentOwner } from '@/lib/publish-owner';
import { hourlyRate, listMinutes, mailBudget, marketingSites, previewMailShares, reportRecord } from '@/lib/marketing';
import { latestSeoMonths } from '@/lib/seo-tracking';
import { readDomains } from '@/lib/custom-domains';
import { addonBilling, billedSiteCount, readAddonBilling } from '@/lib/billing-addons';
import { blankSite, readLedgerStrict, type HostedSite } from '@/lib/trials';
import { localDay } from '@/lib/monthly-report';
import { asClientSees, fetchSiteReport, FETCH_WHY, reportMaster } from '@/lib/report-client';
import { getD1 } from '@/lib/db';
import { site, siteTimeZone } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Marketing', robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  failed: 'That couldn’t be saved just now, and nothing changed. Try again.',
  email: 'That isn’t one email address yet. Nothing was saved.',
  minutes: 'Give a day, a part and whole minutes (1 to 600). Nothing was saved.',
  rate: 'That isn’t an hourly rate yet: type dollars, like 40 or 42.50. Nothing was saved.',
  mailcap: 'Pick one of the caps, with Email newsletters on. Nothing was saved.',
  budget: 'Type whole numbers: an hour from 1 to 20,000, a day from 1 to 200,000, and the day at least the hour. Nothing was saved.',
  competitor: 'That isn’t a website address yet: type one like example.com (not one of ours). Nothing was saved.',
  seo_domain_bad: 'That isn’t a domain the rankings can be checked for: type one like example.com (not a workers.dev address). Nothing was saved.',
  seo_domain_not_served: 'The site’s own address doesn’t forward to that domain (and it isn’t the site’s own domain in use), so its rankings wouldn’t be this site’s. Nothing was saved.',
  seo_domain_unreachable: 'The site couldn’t be asked just now, so the domain couldn’t be checked. Nothing was saved; try again in a minute.',
  seo_domain_scoped: 'This site is outside the configured test scope, so the domain was not checked. Nothing was saved.',
  billing: 'Saved, but Stripe didn’t take the change to the add-on charges just now. Press “Bill now” to try again.',
  billing_off: 'Billing isn’t set up on this Worker (no Stripe key), so nothing was billed.',
  billing_scoped: 'Billing is disabled while the test scope is on. Nothing changed.',
  prices_confirm: 'Tick the box first: it confirms every subscriber was told at least 30 days ago. Nothing changed.',
  prices_off: 'New prices couldn’t be applied just now (this needs its database update first). Nothing changed.',
  prices: 'Some subscriptions couldn’t be moved just now (Stripe said no). Press “Apply new prices” again to finish: the ones already moved keep today’s price.',
};

// publiSH's own Marketing tab (lib/marketing.ts): the owner only. For each Live client, last month's numbers and
// this month's to-do come from their site over the signed report request (lib/report-client.ts); a site that
// can't be asked says why on its card. Sites that aren't Live aren't asked.
export default async function MarketingPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) notFound();
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) redirect('/admin');
  const q = (await searchParams) ?? {};
  const db = getD1();
  const now = new Date();
  const today = localDay(now, siteTimeZone());
  const lastMonth = today.previous;
  const master = reportMaster(reportRuntimeEnv(process.env as Record<string, unknown>));
  const scope = siteContactScope(publishLoginEnv());
  const [sites, minutes, rateCents, budget, shares, seoMonths, ledger, addonRows, domains] = await Promise.all([
    marketingSites(db, now),
    listMinutes(db),
    hourlyRate(db),
    mailBudget(db),
    // Read only (never mailShare, which hands the shares out): each green client's share now, the numbers its site gets.
    previewMailShares(db, now).catch(() => null),
    latestSeoMonths(db),
    readLedgerStrict(db).catch(() => new Map<string, HostedSite>()),
    readAddonBilling(db),
    readDomains(db),
  ]);
  const zeroShares = shares ? [...shares].filter(([, s]) => s.hour < 1 || s.day < 1).map(([key]) => key) : [];
  const billedSites = await billedSiteCount(db);
  const cards: MarketingCard[] = await Promise.all(
    sites.filter((s) => !scope.active || scope.base(s.key, s.url) !== null).map(async (s) => {
      const base = scope.base(s.key, s.url);
      const [record, got] = s.live ? await Promise.all([reportRecord(db, s.key, lastMonth), base ? fetchSiteReport(base, s.key, lastMonth, master).then((g) => asClientSees(g, s.client)) : null]) : [{ sentAt: null, error: null }, null];
      return {
        key: s.key,
        name: s.name,
        url: scope.active ? base! : s.url,
        stage: s.stage,
        live: s.live,
        open: s.open,
        reportOn: s.client.enabled,
        reportEmail: s.client.reportEmail,
        editorEmail: s.editorEmail,
        notes: s.client.notes,
        hashtag: s.client.hashtag,
        newsletters: s.client.newsletters,
        ownMail: s.client.ownMail,
        seo: s.client.seo,
        seoCompetitor: s.client.seoCompetitor,
        seoDomain: s.client.seoDomain,
        // The site's own domain in use (without www), for the card's note when the rankings domain differs from it.
        seoOwnDomain: domains.get(s.key)?.inUseAt ? domains.get(s.key)!.hostname.replace(/^www\./, '') : undefined,
        seoLatest: seoMonths.get(s.key) ?? null,
        mailCap: s.client.mailCap,
        // Couldn't be read: left out, so the card says nothing rather than something wrong.
        mailShare: shares ? (shares.get(s.key) ?? null) : undefined,
        billing: addonBilling(ledger.get(s.key) ?? blankSite(s.key), s.client, addonRows.rows.get(s.key) ?? [], addonRows.intervals.get(s.key) ?? null),
        report: s.live && !base ? { ok: false as const, why: 'Report not checked: this site is outside the configured test scope.' } : got === null ? null : got.ok ? got : { ok: false as const, why: FETCH_WHY[got.why] },
        sentAt: record.sentAt,
        error: record.error,
        minutes: minutes.filter((m) => m.key === s.key),
      };
    })
  );
  const code = typeof q.error === 'string' ? q.error : '';
  return (
    <>
    {scope.active && <p role="status">Test scope is on. Only configured test sites are shown.</p>}
    <MarketingBoard
      owner={owner}
      lastMonth={lastMonth}
      today={new Intl.DateTimeFormat('en-CA', { timeZone: siteTimeZone() }).format(now)}
      rateCents={rateCents}
      mailBudget={budget}
      zeroShares={zeroShares}
      cards={cards}
      saved={typeof q.site === 'string' ? q.site : undefined}
      did={typeof q.did === 'string' ? q.did.slice(0, 16) : undefined}
      error={code ? (ERRORS[code] ?? ERRORS.failed) : null}
      rateError={code === 'rate'}
      typedRate={code === 'rate' && typeof q.rate === 'string' ? q.rate.slice(0, 24) : undefined}
      reportsOff={!master}
      billedSites={billedSites}
    />
    </>
  );
}
