import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { getSitePolicy, setPolicyLock } from '@/lib/privacy-policy';
import { H, ownReportKey } from '@/lib/signed-report';
import { checkLockRequest, claimLockNonce, MAX_BODY, signLockResponse, type LockState } from '@/lib/policy-lock';

// POST /api/publish/policy-lock, on a client site: publiSH's owner board reads how this site's policy wording
// stands, or locks it to a pack (docs/policy-picker-design.md, slice 3). Only for a request signed with this site's
// own key (lib/policy-lock.ts); the body is exactly { op: 'read' } or { op: 'lock', kind: pack | null }; the answer
// is signed too. Never on publiSH's own site. Nothing is logged.
const NO_STORE = { 'cache-control': 'no-store' };
const no = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });

function key(): string | null {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return ownReportKey(cf, process.env as Record<string, unknown>);
}

export async function POST(req: Request) {
  if (site().showcase) return no(404, 'not_here');
  const secret = key();
  if (!secret) return no(404, 'not_set_up');
  // Read at most a little more than a request may be, so a huge body is refused before it is hashed.
  const text = await req.text();
  if (text.length > MAX_BODY * 4) return no(413, 'too_big');
  const check = await checkLockRequest(req, text, secret, site().key);
  if (!check.ok) return no(check.why === 'bad_body' ? 400 : 401, check.why);
  const db = getD1();
  const claim = await claimLockNonce(db, check.nonce);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'limited') return no(429, 'too_many');
  const answer = async (status: number, body: object) => {
    const json = JSON.stringify(body);
    return new Response(json, { status, headers: { 'content-type': 'application/json', ...NO_STORE, [H.sig]: await signLockResponse(secret, check.nonce, json) } });
  };
  let changed: boolean | undefined;
  if (check.request.op === 'lock') {
    let result;
    try {
      result = await setPolicyLock(db, check.request.kind);
    } catch {
      return answer(500, { error: 'The lock could not be saved. Has migration 0082 been applied?' });
    }
    if (!result.ok) return answer(409, { error: result.error });
    changed = result.changed;
  }
  const p = await getSitePolicy(db);
  const state: LockState = { locked: p.lock, by: p.lockBy, shown: p.kind, underlying: p.underlying };
  return answer(200, changed === undefined ? state : { ...state, changed });
}
