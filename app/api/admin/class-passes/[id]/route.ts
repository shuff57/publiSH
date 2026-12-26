import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { auth } from '@/lib/auth/config';
import { site } from '@/lib/site';
import { deliverPass, getPass } from '@/lib/class-passes';
import { refundPass, retryPassRefund } from '@/lib/class-pass-refund';
import { passBase, sendPassMail } from '@/lib/class-pass-send';

export const dynamic = 'force-dynamic';

// POST /api/admin/class-passes/<id>  body: { action: 'refund', cents } | { action: 'retry' } | { action: 'resend' } | { action: 'cleared' }
// Admin → Classes → Passes (lib/class-passes.ts, lib/class-pass-refund.ts):
// - refund: the unused share, to the card it was paid with. `cents` must be what the admin was shown (refundQuote now),
//   so a pass that changed meanwhile is refused rather than refunded a different amount.
// - retry: Try again on a refund Stripe refused (the same amount and key).
// - resend: a new code and link to the holder's email (the old ones stop working).
// - cleared: a refund that failed at Stripe after it was counted has been refunded again by hand; the flag goes.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!site().classes) return fail('Not found', 404);
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body && typeof json.body === 'object' ? json.body : {}) as Record<string, unknown>;
  const db = getD1();
  const p = await getPass(db, id);
  if (!p) return fail('Not found', 404);
  const actor = (await auth())?.user?.email ?? null;
  if (body.action === 'refund') {
    // The amount shown must be what it refunds now: refundPass works it out again under its own guard and refuses any other.
    const cents = Number(body.cents);
    if (!Number.isInteger(cents) || cents <= 0) return fail('Refresh the page and try again.');
    const r = await refundPass(db, id, { by: 'client', actor, send: sendPassMail, expectCents: cents });
    return r.ok ? ok({ cents: r.cents }) : fail(r.error, r.status);
  }
  if (body.action === 'retry') {
    const r = await retryPassRefund(db, id, { by: 'client', actor, send: sendPassMail });
    return r.ok ? ok({ cents: r.cents }) : fail(r.error, r.status);
  }
  if (body.action === 'cleared') {
    // A refund that failed at Stripe after it was counted, refunded again by hand in Stripe: the flag goes.
    const r = await db.prepare(`UPDATE class_passes SET refund_failed = 0 WHERE id = ? AND status = 'refunded' AND refund_failed = 1`).bind(id).run();
    return (r.meta?.changes ?? 0) === 1 ? ok({ cleared: true }) : fail('Nothing to clear on this pass.', 409);
  }
  if (body.action === 'resend') {
    const base = passBase();
    if (!base) return fail('The site’s address isn’t set, so no email can link to the pass.', 503);
    const r = await deliverPass(db, id, sendPassMail, { base, reissue: true });
    if (r === 'sent') return ok({ sent: true });
    if (r === 'busy') return fail('A new code went out less than 10 minutes ago. Please wait a little.', 409);
    if (r === 'not active') return fail('Only an active pass can get a new code.', 409);
    if (r === 'frozen') return fail('This pass’s payment is disputed at the bank, so it can’t get a new code until the bank decides.', 409);
    return fail('The email didn’t go. Please try again later.', 502);
  }
  return fail('Unknown action');
}
