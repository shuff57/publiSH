import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import MarketingBoard, { type MarketingCard } from '@/components/owner/MarketingBoard';
import { currentOwner } from '@/lib/publish-owner';
import { ownerSiteRows } from '@/lib/publish-owner-sites';
import { readLedger } from '@/lib/trials';
import { checklist, listMarketing, reportRecord } from '@/lib/marketing';
import { localDay } from '@/lib/monthly-report';
import { fetchSiteReport, FETCH_WHY, reportMaster } from '@/lib/report-client';
import { getD1 } from '@/lib/db';
import { site, siteTimeZone } from '@/lib/site';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Marketing', robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  failed: 'That couldn’t be saved just now, and nothing changed. Try again.',
  email: 'That isn’t one email address yet. Nothing was saved.',
};

// publiSH's own Marketing tab (lib/marketing.ts): the owner only. Last month's numbers come from each client's
// site over a signed request (lib/report-client.ts); a site that can't be asked says why on its card.
export default async function MarketingPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) notFound();
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) redirect('/admin');
  const q = (await searchParams) ?? {};
  const db = getD1();
  const rows = ownerSiteRows().filter((r) => !r.staging);
  const [clients, ledger] = await Promise.all([listMarketing(db), readLedger(db)]);
  const now = new Date();
  const today = localDay(now, siteTimeZone());
  const month = today.month;
  const lastMonth = today.previous;
  const master = reportMaster(process.env as Record<string, unknown>);
  const on = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i && clients.get(r.key)?.enabled);
  const cards: MarketingCard[] = await Promise.all(
    on.map(async (r) => {
      const c = clients.get(r.key)!;
      const [state, record, got] = await Promise.all([checklist(db, r.key, month), reportRecord(db, r.key, lastMonth), fetchSiteReport(r.url, r.key, lastMonth, master)]);
      return {
        key: r.key,
        name: ledger.get(r.key)?.client || r.name,
        url: r.url.replace(/\/$/, ''),
        reportEmail: c.reportEmail,
        editorEmail: ledger.get(r.key)?.editorEmail ?? '',
        notes: c.notes,
        done: [...state.done],
        last: Object.fromEntries(state.last),
        report: got.ok ? got : { ok: false as const, why: FETCH_WHY[got.why] },
        note: record.note,
        sentAt: record.sentAt,
        error: record.error,
      };
    })
  );
  const others = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i && !clients.get(r.key)?.enabled).map((r) => ({ key: r.key, name: ledger.get(r.key)?.client || r.name }));
  const code = typeof q.error === 'string' ? q.error : '';
  return (
    <MarketingBoard
      owner={owner}
      month={month}
      lastMonth={lastMonth}
      cards={cards}
      others={others}
      saved={typeof q.site === 'string' ? q.site : undefined}
      did={typeof q.did === 'string' ? q.did.slice(0, 16) : undefined}
      error={code ? (ERRORS[code] ?? ERRORS.failed) : null}
      reportsOff={!master}
    />
  );
}
