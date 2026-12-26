import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { claimReportNonce, ownReportKey } from '@/lib/signed-report';
import { checkPhrasesRequest, H, signPhrasesAnswer, sitePhrasesKey } from '@/lib/signed-seo-targets';
import { getProfile } from '@/lib/site-profile';

// GET /api/publish/seo-phrases, on a client site: its Get started search phrases (lib/site-profile.ts, up to 10), for
// the SEO tracking job's list on publiSH (lib/seo-targets.ts). Only for a request signed with this site's phrases key
// (HMAC of its own REPORT_KEY, lib/signed-seo-targets.ts); the answer is signed too. Never on publiSH's own site. The
// phrases and nothing else. Nothing is logged. Requests count toward the same hourly number as the report's.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

function reportKey(): string | null {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return ownReportKey(cf, process.env as Record<string, unknown>);
}

export async function GET(req: Request) {
  if (site().showcase) return no(404, 'not_here');
  const rk = reportKey();
  if (!rk) return no(404, 'not_set_up');
  const key = await sitePhrasesKey(rk);
  const check = await checkPhrasesRequest(req, key, site().key);
  if (!check.ok) return no(401, check.why);
  const db = getD1();
  const claim = await claimReportNonce(db, check.nonce);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'limited') return no(429, 'too_many');
  const stored = await getProfile(db, () => false);
  if (stored.failed) return no(503, 'unreadable');
  const body = JSON.stringify({ phrases: stored.profile.phrases });
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signPhrasesAnswer(key, check.nonce, body) } });
}
