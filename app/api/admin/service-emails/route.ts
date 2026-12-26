import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { site } from '@/lib/site';
import { forAdmin, getServiceEmail, isServiceKind, saveServiceEmail } from '@/lib/service-emails';
import { cartRemindersHere } from '@/lib/cart-reminders';

export const dynamic = 'force-dynamic';

const MAX_BODY = 16 * 1024;

// GET /api/admin/service-emails?kind=review_request|form_autoreply: one service email's settings (lib/service-emails.ts).
export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const kind = new URL(req.url).searchParams.get('kind');
  if (!isServiceKind(kind)) return fail('Unknown email.', 404);
  return ok(forAdmin(await getServiceEmail(getD1(), kind, site().name)));
}

// PUT /api/admin/service-emails  body: { kind, enabled, days?, subject, heading?, body }: the review request (Admin →
// Reviews) or the contact form auto-reply (Admin → Contacts), switched on or off and worded. Admin, from the sign-in
// address only (guardWrite: isSessionOrigin).
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const size = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isFinite(size)) return fail('Send the size of the request.', 411);
  if (size > MAX_BODY) return fail('That is too long to save.', 413);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = json.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Invalid request.');
  // The cart reminder needs this Worker's hourly trigger (lib/cart-reminders.ts cartRemindersHere): without it, nothing
  // could ever be sent, so it can't be switched on.
  const b = body as Record<string, unknown>;
  if (b.kind === 'cart_reminder' && b.enabled === true && !cartRemindersHere()) return fail('Cart reminders can’t run on this site yet. Ask us to switch on its hourly job first.', 409);
  const r = await saveServiceEmail(getD1(), b);
  if (!r.ok) return fail(r.error, r.status);
  const kind = (body as { kind: string }).kind as Parameters<typeof getServiceEmail>[1];
  return ok(forAdmin(await getServiceEmail(getD1(), kind, site().name)));
}
