import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { hashPassword } from '@/lib/auth/password';
import { passwordLoginAllowed } from '@/lib/auth/grace';
import { isOpenPreview, previewEmail } from '@/lib/preview';
import { storedStage } from '@/lib/site-stage';
import { checkRequest, claimNonce, H, newPreviewPassword, ownPasswordKey, signResponse } from '@/lib/preview-password';

// POST /api/publish/preview-password, on a client site: publiSH's owner board asks for a new password for
// this site's one preview editor login (lib/preview-password.ts). Signed with this site's own key; the site
// picks the account (its own preview login, never one named in the request) and the password, and answers
// once. Only while the site is a preview or a free trial by the board's own word. Nothing is logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

function key(): string | null {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return ownPasswordKey(cf) ?? ownPasswordKey(process.env as Record<string, unknown>);
}

export async function POST(req: Request) {
  if (site().showcase) return no(404, 'not_here');
  const secret = key();
  if (!secret) return no(404, 'not_set_up');
  const check = await checkRequest(req, secret, site().key);
  if (!check.ok) return no(401, check.why);
  // A preview or a trial only: never 4U3D, never a site whose stage is not the board's, never once password
  // sign-in has ended (lib/auth/grace.ts), and only when the stage the board last gave is stored here
  // (lib/site-stage.ts). The PREVIEW var alone is not enough: it is also the fallback when publiSH and
  // this database can't be read, which a live site must never fall back into here.
  if (site().key === '3d4u' || !site().stageFromBoard || !isOpenPreview() || !passwordLoginAllowed()) return no(403, 'not_a_preview');
  const db = getD1();
  const stage = await storedStage(db);
  if (stage !== 'preview' && stage !== 'trial') return no(403, 'not_a_preview');
  const claim = await claimNonce(db, check.nonce);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'limited') return no(429, 'too_many');
  const email = previewEmail(site().key);
  const password = newPreviewPassword();
  const { hash, salt } = await hashPassword(password);
  // An existing preview login only: this never makes an account. Every session it had ends
  // (password_changed_at, lib/auth/config.ts).
  const res = (await db
    .prepare('UPDATE admin_users SET password_hash = ?, salt = ?, password_changed_at = ? WHERE lower(email) = ?')
    .bind(hash, salt, new Date().toISOString(), email)
    .run()) as { meta?: { changes?: number } };
  if (!res?.meta?.changes) return no(404, 'no_preview_login');
  const body = JSON.stringify({ email, password });
  return new Response(body, {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signResponse(secret, check.nonce, body) },
  });
}
