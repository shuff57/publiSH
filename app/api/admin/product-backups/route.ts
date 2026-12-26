import { fail, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { isSessionOrigin } from '@/lib/same-origin';

// Backups belong to the signed-in admin, not to the entire team. Never use
// the shared platform support identity (id 0) for private working copies.
async function owner(req?: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (req && !isSessionOrigin(req)) return fail('Forbidden', 403);
  const id = Number(guard.session.user.id);
  return Number.isSafeInteger(id) && id > 0 ? id : fail('Sign in with a shop account.', 403);
}

const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

export async function GET() {
  const admin = await owner();
  if (typeof admin !== 'number') return admin;
  const { results } = await getD1().prepare(
    'SELECT id, payload, saved_at FROM admin_product_backups WHERE admin_id = ? ORDER BY saved_at DESC, id'
  ).bind(admin).all();
  const response = ok(results);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export async function PUT(req: Request) {
  const admin = await owner(req);
  if (typeof admin !== 'number') return admin;
  if (Number(req.headers.get('content-length')) > 200000) return fail('This copy is too large.', 413);
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const { id, payload, previous } = (parsed.body ?? {}) as { id?: unknown; payload?: unknown; previous?: unknown };
  if (!validId(id) || typeof payload !== 'string' || payload.length < 40 || payload.length > 96000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return fail('Invalid product copy.');
  const db = getD1();
  if (previous !== undefined) {
    if (typeof previous !== 'string' || previous.length < 40 || previous.length > 96000) return fail('Invalid previous copy.');
    // Compare the actual encrypted version. Two devices can save in the same second.
    const changed = await db.prepare(
      'UPDATE admin_product_backups SET payload = ?, saved_at = unixepoch() WHERE admin_id = ? AND id = ? AND payload = ?'
    ).bind(payload, admin, id, previous).run();
    if (!changed.meta.changes) {
      const current = await db.prepare('SELECT payload FROM admin_product_backups WHERE admin_id = ? AND id = ?')
        .bind(admin, id).first<{ payload: string }>();
      if (current?.payload !== payload) return fail('This private copy changed or was removed on another device.', 409);
    }
    return ok({ id });
  }
  // A retry can acknowledge an existing copy, never overwrite another device.
  const inserted = await db.prepare(
    `INSERT OR IGNORE INTO admin_product_backups (admin_id, id, payload)
     SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM admin_product_backups WHERE admin_id = ?) < 12`
  ).bind(admin, id, payload, admin).run();
  if (!inserted.meta.changes) {
    const copy = await db.prepare('SELECT payload FROM admin_product_backups WHERE admin_id = ? AND id = ?')
      .bind(admin, id).first<{ payload: string }>();
    if (!copy) return fail('Your account holds 12 copies. Remove one before saving another.', 409);
    if (copy.payload !== payload) return fail('That copy already exists.', 409);
  }
  return ok({ id });
}

export async function DELETE(req: Request) {
  const admin = await owner(req);
  if (typeof admin !== 'number') return admin;
  const id = new URL(req.url).searchParams.get('id');
  if (!validId(id)) return fail('Invalid copy.');
  await getD1().prepare('DELETE FROM admin_product_backups WHERE admin_id = ? AND id = ?').bind(admin, id).run();
  return ok({ id });
}
