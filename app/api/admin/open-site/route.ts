import { fail, guardWrite, ok } from '@/lib/admin-api';
import { getD1 } from '@/lib/db';
import { canAskToOpen, requestOpen } from '@/lib/open-site';

export const dynamic = 'force-dynamic';

// The owner asks the team to open the site. Nothing from the browser goes in the message, and nothing opens here.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!canAskToOpen()) return fail('Your site is open already. Load this page again.', 409);
  const result = await requestOpen(getD1());
  if (result === 'busy') return fail('We are sending it already. Wait a moment, then look again.', 409);
  if (result === 'early') return fail('Publish your Home page first. Then we can open your site.', 409);
  if (result === 'unsure') return fail('We could not check if it went through. Write to support@lefthanddev.com to be sure.', 503);
  if (result !== 'sent') return fail('It did not go through. Try again, or write to support@lefthanddev.com.', 503);
  return ok({ sent: true });
}
