import { requireAdmin } from '@/lib/auth/guards';
import { configuredSite } from '@/lib/site';
import { getD1 } from '@/lib/db';
import { setShopStatus } from '@/lib/go-live';
import { launchPaymentProblems } from '@/lib/payment-setup';
import { later } from '@/lib/later';
import { sendRestockAlerts } from '@/lib/stock-notifications';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

// Poll readiness without returning credentials or provider errors.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const response = ok({ paymentsReady: (await launchPaymentProblems()).length === 0 });
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

// PUT /api/admin/live: the Go Live switch and the offline message. Going live is refused while
// checkout cannot take payments (goLiveProblems); going offline always works.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { live?: unknown; offlineMessage?: unknown };
  const update: { live?: boolean; offlineMessage?: string } = {};
  if (b.live !== undefined) {
    if (typeof b.live !== 'boolean') return fail('live must be true or false.');
    // A site set up with nothing for sale is its whole website: card payments never hold it offline.
    if (b.live && !configuredSite().noShop) {
      const problems = await launchPaymentProblems();
      if (problems.length) return fail(`Not ready to go live: ${problems.join(' ')}`, 409);
    }
    update.live = b.live;
  }
  if (b.offlineMessage !== undefined) {
    if (typeof b.offlineMessage !== 'string') return fail('The offline message must be text.');
    const m = b.offlineMessage.trim();
    if (!m) return fail('Write a short message for the offline page.');
    if (m.length > 300) return fail('The offline message can be at most 300 characters.');
    update.offlineMessage = m;
  }
  await setShopStatus(getD1(), update);
  // Restocks made while the shop was offline are announced now that the links work.
  if (update.live) void later(sendRestockAlerts(getD1()));
  return ok(update);
}
