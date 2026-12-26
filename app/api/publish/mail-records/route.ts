import { readHostname } from '@/lib/custom-domains';
import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { ownerEnv } from '@/lib/publish-owner';
import { site } from '@/lib/site';
import { resolveSiteKey } from '@/lib/sites';
import { newsDomain, readRecords, storeNewsRecords, storeScriptRecords } from '@/lib/site-mail';
import { MAX_BODY, checkMailRecords, claimMailNonce, mailMaster } from '@/lib/signed-mail-records';

// POST /api/publish/mail-records (publiSH's Worker only): the setup-call script sends one site's mail records
// (lib/signed-mail-records.ts). No session and no Origin: it is believed only when its signature, made with THAT site's
// key, checks out. It writes only the records of the site and mail domain the owner already saved on the board, never
// the mail domain itself, the "Move their mail here" tick or any other site. In the showcase gate's EXTERNAL_POSTS.
// With "for": "newsletters" (the newsletter setup, Phase 3) the records are the newsletter subdomain's, every name under
// news.<mail domain>, kept apart from the mailbox records (lib/site-mail.ts storeNewsRecords). The signature covers the
// whole body, so the marker can't be added or removed in transit.
const answer = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const master = mailMaster(ownerEnv());
  if (!master) return answer(503, { ok: false, error: 'not_set_up' });
  // Read with a byte cap (a chunked body with no length is held to it too), never buffered whole first.
  const read = await readCapped(req, MAX_BODY);
  if (!read.ok) return answer(read.why === 'too_big' ? 413 : 400, { ok: false, error: read.why === 'too_big' ? 'too_big' : 'bad_body' });
  const raw = read.text;
  if (!raw) return answer(400, { ok: false, error: 'bad_body' });
  let body: { site?: unknown; domain?: unknown; records?: unknown; for?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return answer(400, { ok: false, error: 'bad_body' });
  }
  // An old key (3d4u) is its site under the current key; the signature is over the stable key either way.
  const key = resolveSiteKey(typeof body?.site === 'string' ? body.site : '');
  const domain = typeof body?.domain === 'string' ? body.domain : '';
  const host = readHostname(domain);
  if (!/^[a-z0-9-]{1,40}$/.test(key) || !('host' in host) || host.host !== domain) return answer(400, { ok: false, error: 'bad_body' });
  const check = await checkMailRecords(req, master, key, domain, raw);
  if (!check.ok) return answer(401, check.why === 'stale' ? { ok: false, error: 'stale', off_by_seconds: check.offBy } : { ok: false, error: check.why });
  const db = getD1();
  const claim = await claimMailNonce(db, key, check.nonce);
  if (claim === 'replay') return answer(401, { ok: false, error: 'replay' });
  if (claim === 'limited') return answer(429, { ok: false, error: 'limited' });
  if (body.for !== undefined && body.for !== 'newsletters') return answer(400, { ok: false, error: 'bad_body' });
  const forNews = body.for === 'newsletters';
  const records = readRecords(body.records, forNews ? newsDomain(domain) : domain);
  if (!records) return answer(400, { ok: false, error: 'bad_records' });
  // The owner types the mail domain on the card first; the script can't make one.
  if ((await (forNews ? storeNewsRecords : storeScriptRecords)(db, key, domain, records)) !== 'ok') return answer(409, { ok: false, error: 'not_on_board' });
  console.log(forNews ? '[mail] newsletter records stored' : '[mail] records stored', records.length);
  return answer(200, { ok: true, stored: records.length });
}
