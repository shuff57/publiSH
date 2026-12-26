import { guardWrite, fail, ok } from '@/lib/admin-api';
import { getD1 } from '@/lib/db';
import { getShopStatus, goLiveProblems } from '@/lib/go-live';
import { requestPaymentSetup } from '@/lib/payment-setup';
import { connectConfig } from '@/lib/stripe-connect';
import { site } from '@/lib/site';

// No client-supplied address, credentials, or message. Never changes shop visibility.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const db = getD1();
  if (site().noShop || site().orderBy || connectConfig() || !goLiveProblems().length || (await getShopStatus(db)).live) {
    return fail('Check your shop settings. Payment setup is no longer required here.', 409);
  }
  const result = await requestPaymentSetup(db);
  if (result === 'busy') return fail('A request is already being sent. Check again shortly.', 409);
  if (result !== 'sent') return fail('We couldn’t send the request. Try again or email support@lefthanddev.com.', 503);
  return ok({ sent: true });
}
