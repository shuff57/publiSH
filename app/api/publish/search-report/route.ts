import { ownerEnv } from '@/lib/publish-owner';
import { reportRuntimeEnv } from '@/lib/report-runtime';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { marketingSites } from '@/lib/marketing';
import { reportMaster } from '@/lib/report-client';
import { siteReportKey, H } from '@/lib/signed-report';
import { claimFlagsNonce } from '@/lib/signed-flags';
import { checkSearchReportSignature, readSearchReportRequest, signSearchReportAnswer, siteSearchReportKey } from '@/lib/signed-search-report';
import { searchMonthFor } from '@/lib/search-numbers';
import { checkRateLimit } from '@/lib/rate-limit';

// GET /api/publish/search-report?site=<key>&month=YYYY-MM (publiSH's Worker only): a client site's Google Search Console
// month, for its Admin → Report (lib/signed-search-report.ts, lib/search-numbers.ts). Only for a request signed with
// that site's own search report key, and only for a site on the board; anyone else gets the same answer as a bad
// signature (checked after the signature, so nothing is read for a forged request). Every site on the board may ask:
// Search Console isn't an add-on. The answer is signed too: { listed, search: <the month> | null }. At most
// RATE_POLICIES.searchReport an hour per site; nonces go in flags_requests with the flags'. Never cached; nothing logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request) {
  if (!site().showcase) return no(404, 'not_here');
  const master = reportMaster(reportRuntimeEnv(ownerEnv()));
  if (!master) return no(404, 'not_set_up');
  const r = readSearchReportRequest(req);
  if (!r.ok) return no(r.why === 'bad_query' ? 400 : 401, r.why);
  const key = await siteSearchReportKey(await siteReportKey(master, r.site));
  if (!(await checkSearchReportSignature(req, key, r))) return no(401, 'bad_signature');
  const db = getD1();
  const s = (await marketingSites(db)).find((x) => x.key === r.site);
  if (!s) return no(401, 'bad_signature');
  if (!(await checkRateLimit(db, 'searchReport', r.site)).allowed) return no(429, 'too_many');
  if (!(await claimFlagsNonce(db, r.nonce))) return no(409, 'replay');
  const body = JSON.stringify(await searchMonthFor(db, s, r.month));
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signSearchReportAnswer(key, r.nonce, body) } });
}
