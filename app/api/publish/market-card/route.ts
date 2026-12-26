import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { H, ownReportKey } from '@/lib/signed-report';
import { checkMarketRequest, claimMarketNonce, readCreditSlugs, signMarketResponse } from '@/lib/signed-market';
import { buildCard, creditPiecesOnShop, noteCardAnswer } from '@/lib/market-listing';

// GET /api/publish/market-card, on a hosted site: its card for publiSH's makers directory (lib/market-listing.ts),
// or { listed: false } when the owner hasn't ticked "List my shop". Only for a request signed with this site's own
// key (lib/signed-market.ts); the answer is signed for that request. Never on publiSH's own site. Nothing is logged.
// What it answered is noted before it is sent (lib/market-listing.ts noteCardAnswer): Ask AI waits for a "not listed".
// When the pull also asks about the shop's "Made together" pieces (signed slugs, lib/signed-market.ts readCreditSlugs),
// a listed card says which are still on the shop (creditPieces.present, lib/market-listing.ts creditPiecesOnShop);
// behind the Go Live switch it says nothing about them.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

function key(): string | null {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return ownReportKey(cf, process.env as Record<string, unknown>);
}

export async function GET(req: Request) {
  if (site().showcase) return no(404, 'not_here');
  const secret = key();
  if (!secret) return no(404, 'not_set_up');
  const check = await checkMarketRequest(req, secret, site().key);
  if (!check.ok) return no(check.why === 'bad_query' ? 400 : 401, check.why);
  const db = getD1();
  const claim = await claimMarketNonce(db, check.nonce);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'limited') return no(429, 'too_many');
  const card = await buildCard(db);
  await noteCardAnswer(db, card.listed);
  const asked = card.listed ? await readCreditSlugs(req, secret, check.nonce) : null;
  const present = asked ? await creditPiecesOnShop(db, asked) : null;
  const body = JSON.stringify(present ? { ...card, creditPieces: { present } } : card);
  return new Response(body, {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signMarketResponse(secret, check.nonce, body) },
  });
}
