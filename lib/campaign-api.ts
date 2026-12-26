// Shared plumbing for the Admin → Email routes (app/api/admin/email): a size-capped JSON body, and no Admin → Email at
// all on publiSH's own site (its Worker redirects /api/admin anyway: lib/showcase.ts).
import { fail } from './admin-api';
import { bodyTooBig } from './body-size';
import { site } from './site';
import { MAX_BODY_BYTES } from './campaign-blocks';

export const notHere = () => (site().showcase ? fail('Not found', 404) : null);

/**
 * The request's JSON. Refused before it is read when it has no Content-Length (411) or says it is over MAX_BODY_BYTES
 * (413, lib/body-size.ts), and again after reading if the body is bigger than it said.
 */
export async function cappedJson(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; res: Response }> {
  const refused = bodyTooBig(req, MAX_BODY_BYTES);
  if (refused) return { ok: false, res: fail(refused.status === 411 ? 'Send the size of the request.' : 'That email is too big to save.', refused.status) };
  const raw = await req.text().catch(() => '');
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return { ok: false, res: fail('That email is too big to save.', 413) };
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, res: fail('Invalid JSON') };
  }
}
