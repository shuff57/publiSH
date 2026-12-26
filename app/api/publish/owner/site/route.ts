import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { resolveSiteKey, SITES } from '@/lib/sites';
import { isSafeSiteKey } from '@/lib/site-config';
import { trackProvisionedSite } from '@/lib/join';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';

// "Add a site made by hand" on publiSH's /admin (showcase Worker only): form POST { site, name? }. Needs the
// owner session (lib/publish-owner.ts). Writes one ledger row, a preview (lib/trials.ts), so the board lists
// the site and can switch its stage. It never reaches the site, and a built-in site is refused (it is listed already).
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? '').trim());
  if (!form || !isSafeSiteKey(key) || Object.prototype.hasOwnProperty.call(SITES, key)) return back(origin, '?error=add_failed');
  try {
    await trackProvisionedSite(getD1(), key, String(form.get('name') ?? ''));
  } catch {
    return back(origin, '?error=add_failed');
  }
  const at = `&site=${encodeURIComponent(key)}&did=track#site-${encodeURIComponent(key)}`;
  return back(origin, `?saved=${encodeURIComponent(key)}${at}`);
}
