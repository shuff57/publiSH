import { isDropStore } from '@/lib/storefront';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getD1 } from '@/lib/db';
import { cleanEmail } from '@/lib/owner-input';
import { isOpenPreview } from '@/lib/preview';
import { publicSite, site } from '@/lib/site';
import { getProfile } from '@/lib/site-profile';
import type { LaunchReadiness } from '@/lib/launch-readiness';

// The owner board needs the type of public contact method and whether a domain was requested.
export const dynamic = 'force-dynamic';

export async function GET() {
  const config = site();
  if (config.showcase || !isOpenPreview()) return new Response('Not found', { status: 404 });
  const stored = await getProfile(getD1(), (url) => IMAGE_URL.test(url) && !url.startsWith('https://'));
  if (stored.failed) return new Response('Setup details unavailable', { status: 503 });
  const readiness: LaunchReadiness = {
    contact: config.contactForm || isDropStore(config) ? 'form' : cleanEmail(publicSite().supportEmail) ? 'email' : null,
    domainRequested: Boolean(stored.profile.domain),
  };
  return Response.json(readiness, { headers: { 'Cache-Control': 'no-store' } });
}
