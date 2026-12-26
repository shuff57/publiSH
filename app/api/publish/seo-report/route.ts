import { ownerEnv } from '@/lib/publish-owner';
import { reportRuntimeEnv } from '@/lib/report-runtime';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { marketingSites } from '@/lib/marketing';
import { reportMaster } from '@/lib/report-client';
import { siteReportKey, H } from '@/lib/signed-report';
import { claimFlagsNonce } from '@/lib/signed-flags';
import { checkSeoReportSignature, readSeoReportRequest, signSeoReportAnswer, siteSeoReportKey } from '@/lib/signed-seo-report';
import { seoMonthOf } from '@/lib/seo-tracking';
import { checkRateLimit } from '@/lib/rate-limit';

// GET /api/publish/seo-report?site=<key>&month=YYYY-MM (publiSH's Worker only): a client site's SEO tracking month, for
// its Admin → Report (lib/signed-seo-report.ts). Only for a request signed with that site's own SEO report key, and only
// for a site on the board with SEO tracking ticked; anyone else gets the same answer as a bad signature (checked after
// the signature, so nothing is read for a forged request). The answer is signed too: { seo: <the month> | null }. At most
// RATE_POLICIES.seoReport an hour per site; nonces go in flags_requests with the flags'. Never cached; nothing logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request) {
  if (!site().showcase) return no(404, 'not_here');
  const master = reportMaster(reportRuntimeEnv(ownerEnv()));
  if (!master) return no(404, 'not_set_up');
  const r = readSeoReportRequest(req);
  if (!r.ok) return no(r.why === 'bad_query' ? 400 : 401, r.why);
  // The signature first: nothing is read for a request that isn't that site's own, and an unticked site answers the
  // same way and in the same time as any other (no telling who has SEO tracking).
  const key = await siteSeoReportKey(await siteReportKey(master, r.site));
  if (!(await checkSeoReportSignature(req, key, r))) return no(401, 'bad_signature');
  const db = getD1();
  if (!(await marketingSites(db)).some((s) => s.key === r.site && s.client.seo)) return no(401, 'bad_signature');
  if (!(await checkRateLimit(db, 'seoReport', r.site)).allowed) return no(429, 'too_many');
  if (!(await claimFlagsNonce(db, r.nonce))) return no(409, 'replay');
  const body = JSON.stringify({ seo: await seoMonthOf(db, r.site, r.month) });
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signSeoReportAnswer(key, r.nonce, body) } });
}
