import { reportRuntimeEnv } from '@/lib/report-runtime';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { reportMaster } from '@/lib/report-client';
import { H, siteReportKey } from '@/lib/signed-report';
import { readCapped } from '@/lib/read-capped';
import { pullTargets } from '@/lib/market';
import { askCredit, creditMaker, makerForSite, pieceChanged, pieceGone, refText, removeCredit, siteAnswer, type AskResult } from '@/lib/credits';
import { onOwnOrigin, storeCreditPhoto } from '@/lib/credit-photos';
import { marketBucket } from '@/lib/market-bucket';
import { later } from '@/lib/later';
import { checkCreditSignature, claimCreditNonce, MAX_ASK_BODY, readCreditRequest, signCreditAnswer } from '@/lib/signed-credits';
import { sendEmail } from '@/lib/email/transport';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// /api/publish/credits?site=<key> (publiSH's Worker only): a hosted shop's "Made together" credits (lib/credits.ts).
// Only a request signed with that site's own key is believed (lib/signed-credits.ts), and only for a site on the
// board; every answer is signed for the request's nonce. The shop is always the seller: it is taken from the signed
// site key, never from the body.
// - GET: what shows on the shop's pages, its own requests, and the listed makers it can pick (lib/credits.ts siteAnswer).
// - POST {action: 'ask', partner, slug, name, photo}: ask a listed maker for a credit on one of the shop's pieces.
//   publiSH builds the piece's link itself, from the shop's own address and the slug. A photo is taken only from one
//   of the shop's own origins (else 'bad_photo'), and copied to publiSH after the answer (lib/credit-photos.ts).
// - POST {action: 'remove', id}: withdraw a request or remove a credit.
// - POST {action: 'piece', slug, gone, name, photo}: one of the shop's pieces went off the shop (its open requests and
//   credits are hidden at once and deleted after 7 days still gone, lib/credits.ts pieceGone) or is on it with this
//   name and main photo (they follow, and a hidden credit shows again). A photo not on the shop's own addresses is
//   left out and the name still applied: the answer is 'ok' and the kept photo stays as it was. Sent by the shop's
//   admin after a save.
// Every link and photo in an answer is on the publiSH that answered (live or staging). Never cached. Nothing is logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

async function signed(req: Request): Promise<{ ok: true; site: string; key: string; nonce: string; body: string } | { ok: false; res: Response }> {
  if (!site().showcase) return { ok: false, res: no(404, 'not_here') };
  const master = reportMaster(reportRuntimeEnv(process.env as Record<string, unknown>));
  if (!master) return { ok: false, res: no(404, 'not_set_up') };
  const r = readCreditRequest(req);
  if (!r.ok) return { ok: false, res: no(r.why === 'bad_query' ? 400 : 401, r.why) };
  if (Number(req.headers.get('content-length') ?? 0) > MAX_ASK_BODY) return { ok: false, res: no(413, 'too_big') };
  const body = req.method === 'GET' ? '' : await readCapped(new Response(req.body), MAX_ASK_BODY);
  if (body === null) return { ok: false, res: no(413, 'too_big') };
  const db = getD1();
  // Only a site on the board. Anyone else gets the same answer as a bad signature.
  if (!(await pullTargets(db, undefined, publishLoginEnv())).some((t) => t.key === r.site)) return { ok: false, res: no(401, 'bad_signature') };
  const key = await siteReportKey(master, r.site);
  if (!(await checkCreditSignature(req, key, r, body))) return { ok: false, res: no(401, 'bad_signature') };
  const claim = await claimCreditNonce(db, r.site, r.nonce);
  if (claim === 'replay') return { ok: false, res: no(409, 'replay') };
  if (claim === 'limited') return { ok: false, res: no(429, 'too_many') };
  return { ok: true, site: r.site, key, nonce: r.nonce, body };
}

async function answer(key: string, nonce: string, data: unknown, status = 200): Promise<Response> {
  const body = JSON.stringify(data);
  return new Response(body, { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signCreditAnswer(key, nonce, body) } });
}

export async function GET(req: Request) {
  const s = await signed(req);
  if (!s.ok) return s.res;
  const data = siteContactScope(publishLoginEnv()).active
    ? { me: null, makers: [], sold: [], helped: [], asked: [] }
    : await siteAnswer(getD1(), s.site, undefined, new URL(req.url).origin);
  return answer(s.key, s.nonce, data);
}

export async function POST(req: Request) {
  const s = await signed(req);
  if (!s.ok) return s.res;
  const db = getD1();
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(s.body) as Record<string, unknown>;
  } catch {
    return answer(s.key, s.nonce, { result: 'bad_request' }, 400);
  }
  const me = await makerForSite(db, s.site);
  if (!me) return answer(s.key, s.nonce, { result: 'not_listed' satisfies AskResult });
  const bucket = marketBucket();
  if (o?.action === 'remove') {
    const id = Number(o.id);
    return answer(s.key, s.nonce, { result: Number.isSafeInteger(id) && (await removeCredit(db, me.id, id, { bucket })) ? 'removed' : 'gone' });
  }
  if (o?.action !== 'ask' && o?.action !== 'piece') return answer(s.key, s.nonce, { result: 'bad_request' }, 400);
  if (o.action === 'ask' && siteContactScope(publishLoginEnv()).active) return answer(s.key, s.nonce, { result: 'test_scope' }, 403);
  const slug = typeof o.slug === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(o.slug) ? o.slug : null;
  if (!slug) return answer(s.key, s.nonce, { result: 'bad_request' }, 400);
  const origins = (await pullTargets(db, undefined, publishLoginEnv())).find((t) => t.key === s.site)!.origins;
  // A photo only from the shop's own addresses (the board's, never one the shop sends): publiSH fetches it.
  const photo = typeof o.photo === 'string' ? o.photo : '';
  const photoOk = !photo || onOwnOrigin(photo, origins);
  if (!photoOk && o.action !== 'piece') return answer(s.key, s.nonce, { result: 'bad_photo' }, 400);
  const keep = (ids: number[]) => {
    for (const id of ids) void later(storeCreditPhoto(db, bucket, id, origins));
  };
  if (o.action === 'piece') {
    if (o.gone === true) await pieceGone(db, me.id, slug);
    else keep(await pieceChanged(db, me.id, slug, { name: typeof o.name === 'string' ? o.name : '', ...(photoOk ? { photo } : {}) }, bucket));
    return answer(s.key, s.nonce, { result: 'ok' });
  }
  const partner = await creditMaker(db, Number(o.partner));
  if (!partner) return answer(s.key, s.nonce, { result: 'no_partner' satisfies AskResult });
  // The piece's link: the shop's own address as the directory knows it (one of its origins), and the checked slug.
  const shop = origins.includes(me.shopUrl.replace(/\/$/, '')) ? me.shopUrl.replace(/\/$/, '') : origins[0];
  const ref = { kind: 'site' as const, slug };
  const result = await askCredit(
    db,
    me.id,
    partner.id,
    { ref, name: typeof o.name === 'string' ? o.name : '', photo, url: `${shop}/piece/${slug}` },
    { send: sendEmail, origin: process.env.NEXT_PUBLIC_SITE_URL || undefined }
  );
  if (result === 'sent' && photo) {
    const row = await db.prepare('SELECT id FROM maker_credits WHERE seller_id = ? AND piece_ref = ? AND partner_id = ?').bind(me.id, refText(ref), partner.id).first<{ id: number }>();
    if (row) keep([Number(row.id)]);
  }
  return answer(s.key, s.nonce, { result });
}
