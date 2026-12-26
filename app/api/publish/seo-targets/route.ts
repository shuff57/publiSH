import { reportRuntimeEnv } from '@/lib/report-runtime';
import { getD1 } from '@/lib/db';
import { ownerEnv } from '@/lib/publish-owner';
import { reportMaster } from '@/lib/report-client';
import { seoTargets } from '@/lib/seo-targets';
import { claimSeoNonce, seoMaster } from '@/lib/signed-seo-results';
import { checkTargetsRequest, H, seoTargetsKey, signTargetsAnswer } from '@/lib/signed-seo-targets';
import { site } from '@/lib/site';
import { siteContactScope } from '@/lib/publish-login-sites';
import { publishLoginEnv } from '@/lib/publish-login';

// GET /api/publish/seo-targets (publiSH's Worker only): the SEO tracking job's list for the month (lib/seo-targets.ts):
// for each client with SEO tracking ticked, { site, domain, competitor, phrases }, and nothing else. Only for a
// request signed with the job's key (HMAC(PUBLISH_SEO_SECRET, "seo-targets"), lib/signed-seo-targets.ts); the answer
// is signed too. One-time nonces and an hourly number, like the results route. In lib/showcase.ts's allowed GETs.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/** The nonces' owner in seo_push_requests: the targets list has its own hourly number, apart from every site's. */
const TARGETS = '_targets';

export async function GET(req: Request) {
  if (!site().showcase) return no(404, 'not_here');
  const env = ownerEnv();
  const master = seoMaster(env);
  const reports = reportMaster(reportRuntimeEnv(env));
  if (!master || !reports) return no(503, 'not_set_up');
  const key = await seoTargetsKey(master);
  const check = await checkTargetsRequest(req, key);
  if (!check.ok) return no(401, check.why);
  const db = getD1();
  const claim = await claimSeoNonce(db, TARGETS, check.nonce);
  if (claim === 'replay') return no(401, 'replay');
  if (claim === 'limited') return no(429, 'limited');
  // Never submit copied client sites to the external SEO job from a scoped staging board.
  const body = JSON.stringify({ v: 1, sites: siteContactScope(publishLoginEnv()).active ? [] : await seoTargets(db, reports) });
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signTargetsAnswer(key, check.nonce, body) } });
}
