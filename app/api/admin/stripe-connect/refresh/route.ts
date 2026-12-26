import { fail } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { siteOrigin } from '@/lib/page-meta';
import { connectConfig } from '@/lib/stripe-connect';
import { connectSeller } from '@/lib/stripe-connect-store';
import { stripeOnboardingResponse } from '../redirect';

// Stripe visits this URL when the first link expires. Only the recorded, signed-in seller may get another.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const config = connectConfig();
  if (!config?.secretKey || guard.session.user.email?.trim().toLowerCase() !== config.email) return fail('Forbidden', 403);
  try {
    const seller = await connectSeller(getD1());
    if (!seller?.account_id || String(seller.admin_id) !== guard.session.user.id) return fail('Forbidden', 403);
    return await stripeOnboardingResponse(config.secretKey, seller.account_id, process.env.AUTH_URL || siteOrigin());
  } catch {
    return fail('Stripe could not renew the link. Return to Settings and try again.', 502);
  }
}
