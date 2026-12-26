import { reportRuntimeEnv } from '@/lib/report-runtime';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { boardRows } from '@/lib/publish-owner-sites';
import { marketingFlagsFor } from '@/lib/marketing';
import { reportMaster } from '@/lib/report-client';
import { H, siteReportKey } from '@/lib/signed-report';
import { checkFlagsSignature, claimFlagsNonce, flagsBody, readFlagsRequest, signFlagsResponse } from '@/lib/signed-flags';

// GET /api/publish/marketing-flags?site=<key> (publiSH's Worker only): a client site's own Marketing settings, the
// add-ons the owner switched on and the board's report switch, for its to-do list on Admin → Report. Private, unlike
// /api/publish/trial-status: only a request signed with that site's own key (lib/signed-flags.ts) is answered, and the
// answer is signed for that request. Never cached. Nothing is logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request) {
  if (!site().showcase) return no(404, 'not_here');
  const master = reportMaster(reportRuntimeEnv(process.env as Record<string, unknown>));
  if (!master) return no(404, 'not_set_up');
  const r = readFlagsRequest(req);
  if (!r.ok) return no(r.why === 'bad_query' ? 400 : 401, r.why);
  const db = getD1();
  // Only a site on the board (a built-in one, or one the ledger lists). Anyone else gets the same answer as a bad signature.
  if (!(await boardRows(db)).some((row) => row.key === r.site)) return no(401, 'bad_signature');
  const key = await siteReportKey(master, r.site);
  if (!(await checkFlagsSignature(req, key, r.site, r.ts!, r.nonce, r.sig!))) return no(401, 'bad_signature');
  if (!(await claimFlagsNonce(db, r.nonce))) return no(409, 'replay');
  const body = flagsBody(await marketingFlagsFor(db, r.site));
  return new Response(body, {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signFlagsResponse(key, r.nonce, body) },
  });
}
