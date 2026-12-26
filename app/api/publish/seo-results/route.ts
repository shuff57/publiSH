import { getD1 } from '@/lib/db';
import { readCapped } from '@/lib/body-size';
import { marketingSites } from '@/lib/marketing';
import { ownerEnv } from '@/lib/publish-owner';
import { readSeoPush, storeSeoResults } from '@/lib/seo-tracking';
import { seoDomain } from '@/lib/seo-targets';
import { readDomains } from '@/lib/custom-domains';
import { MAX_BODY, checkSeoResults, claimSeoNonce, seoMaster } from '@/lib/signed-seo-results';
import { MONTH } from '@/lib/signed-report';
import { site } from '@/lib/site';
import { resolveSiteKey } from '@/lib/sites';

// POST /api/publish/seo-results (publiSH's Worker only): the SEO tracking add-on's job sends one client's month of
// results (lib/seo-tracking.ts readSeoPush, payload v1; sender: scripts/send-seo-results.ts). No session and no Origin: it is believed only when its signature, made with
// THAT site's key, checks out (lib/signed-seo-results.ts). It stores results only for a site on the board with SEO
// tracking ticked and for its own domain, and only the cleaned month, never the body as sent. The body's site is the
// one whose key signed it (the key is derived from it). In the showcase gate's EXTERNAL_POSTS.
const answer = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const master = seoMaster(ownerEnv());
  if (!master) return answer(503, { ok: false, error: 'not_set_up' });
  // Read with a byte cap (a chunked body with no length is held to it too), never buffered whole first.
  const read = await readCapped(req, MAX_BODY);
  if (!read.ok) return answer(read.why === 'too_big' ? 413 : 400, { ok: false, error: read.why === 'too_big' ? 'too_big' : 'bad_body' });
  const raw = read.text;
  if (!raw) return answer(400, { ok: false, error: 'bad_body' });
  let body: { site?: unknown; month?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return answer(400, { ok: false, error: 'bad_body' });
  }
  // An old key (3d4u) is its site under the current key; the signature is over the stable key either way.
  const key = resolveSiteKey(typeof body?.site === 'string' ? body.site : '');
  const month = typeof body?.month === 'string' ? body.month : '';
  if (!/^[a-z0-9-]{1,40}$/.test(key) || !MONTH.test(month)) return answer(400, { ok: false, error: 'bad_body' });
  const check = await checkSeoResults(req, master, key, month, raw);
  if (!check.ok) return answer(401, check.why === 'stale' ? { ok: false, error: 'stale', off_by_seconds: check.offBy } : { ok: false, error: check.why });
  const db = getD1();
  const claim = await claimSeoNonce(db, key, check.nonce);
  if (claim === 'replay') return answer(401, { ok: false, error: 'replay' });
  if (claim === 'limited') return answer(429, { ok: false, error: 'limited' });
  // Only a client on the board with SEO tracking ticked: the job can't start results for anyone else.
  const on = (await marketingSites(db)).find((s) => s.key === key && s.client.seo);
  if (!on) return answer(409, { ok: false, error: 'not_on_board' });
  const results = readSeoPush(body);
  if (!results) return answer(400, { ok: false, error: 'bad_results' });
  // The month must be for this site's domain (lib/seo-targets.ts seoDomain, with the board's rankings domain if set), the
  // one the targets list gave.
  const d = (await readDomains(db)).get(key);
  const domain = seoDomain(on.url, d ? { hostname: d.hostname, inUseAt: d.inUseAt } : null, on.client.seoDomain);
  if (!domain || results.domain !== domain) return answer(409, { ok: false, error: 'wrong_domain' });
  await storeSeoResults(db, key, results);
  console.log('[seo] results stored', results.phrases.length);
  return answer(200, { ok: true, month: results.month, phrases: results.phrases.length });
}
