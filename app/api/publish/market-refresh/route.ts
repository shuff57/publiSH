import { reportRuntimeEnv } from '@/lib/report-runtime';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { reportMaster } from '@/lib/report-client';
import { siteReportKey } from '@/lib/signed-report';
import { checkRefreshSignature, readRefreshRequest } from '@/lib/signed-market';
import { claimRefresh, pullSite, pullTargets } from '@/lib/market';
import { publishLoginEnv } from '@/lib/publish-login';

// POST /api/publish/market-refresh?site=<key> (publiSH's Worker only): a hosted site's "Refresh now" on Admin →
// Settings → Makers market. It carries no data: publiSH answers 202 at once and then pulls that one site the usual
// way (lib/market.ts pullSite), so the site never waits on its own answer. Only a request signed with that site's
// own key (lib/signed-market.ts) is believed; one per site every 10 minutes, except the opt-out ask sent when the owner
// unticks the listing (&why=optout, signed), while publiSH still shows that site. Never cached. Nothing is logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return no(404, 'not_here');
  const master = reportMaster(reportRuntimeEnv(process.env as Record<string, unknown>));
  if (!master) return no(404, 'not_set_up');
  const r = readRefreshRequest(req);
  if (!r.ok) return no(r.why === 'bad_query' ? 400 : 401, r.why);
  const db = getD1();
  // Only a site on the board. Anyone else gets the same answer as a bad signature.
  const target = (await pullTargets(db, undefined, publishLoginEnv())).find((t) => t.key === r.site);
  if (!target) return no(401, 'bad_signature');
  if (!(await checkRefreshSignature(req, await siteReportKey(master, r.site), r))) return no(401, 'bad_signature');
  const claim = await claimRefresh(db, r.site, r.nonce, undefined, r.reason);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'too_soon') return no(429, 'too_soon');
  const pull = pullSite(db, target, master).catch((err) => console.error('[market] refresh pull failed', err?.name ?? 'error'));
  try {
    getCloudflareContext().ctx.waitUntil(pull);
  } catch {
    await pull;
  }
  return new Response(null, { status: 202, headers: { 'cache-control': 'no-store' } });
}
