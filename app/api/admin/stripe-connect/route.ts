import { fail } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { siteOrigin } from '@/lib/page-meta';
import { isSessionOrigin } from '@/lib/same-origin';
import { site } from '@/lib/site';
import { connectConfig, getOrCreateConnectSeller } from '@/lib/stripe-connect';
import { connectSellerRow } from '@/lib/stripe-connect-store';
import { storedSellerMode } from '@/lib/stripe-mode';
import { stripeOnboardingResponse } from './redirect';

export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  const config = connectConfig();
  const email = guard.session.user.email?.trim().toLowerCase();
  const adminId = Number(guard.session.user.id);
  if (!config?.secretKey || !email || config.email !== email || !Number.isSafeInteger(adminId) || adminId <= 0) {
    return fail('Stripe onboarding is available to the shop’s assigned seller.', 403);
  }

  const origin = process.env.AUTH_URL || siteOrigin();
  if (!origin.startsWith('https://')) return fail('Stripe onboarding needs the site’s HTTPS address.', 409);
  // A live account is never replaced from a test Worker (lib/stripe-connect-store.ts reserveConnectSeller): say so plainly.
  const stored = await connectSellerRow(getD1()).catch(() => null);
  if (stored && storedSellerMode(stored) === 'live' && config.mode === 'test') {
    return fail('This shop’s Stripe account takes real payments, so it can’t be set up from this test site. Ask publiSH.', 409);
  }
  try {
    // A sandbox account on a live Worker starts again here, as a new live account ("Set up with Stripe again").
    const seller = await getOrCreateConnectSeller(getD1(), { adminId, email, name: site().name });
    return await stripeOnboardingResponse(config.secretKey, seller.account_id!, origin, req.headers.get('accept') === 'application/json');
  } catch (error) {
    console.error('[stripe-connect] onboarding setup failed', error instanceof Error ? error.name : 'unknown');
    return fail('Stripe could not open onboarding. Try again from Settings.', 502);
  }
}
