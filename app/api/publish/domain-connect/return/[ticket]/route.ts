import { getD1 } from '@/lib/db';
import { usableMaster } from '@/lib/handoff-secret';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { domainConnectReturnSite } from '@/lib/shop-domain-connect';
import { site } from '@/lib/site';

const headers = { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };
const invalid = () => new Response('This link has expired. Open Domain in your shop admin to check your connection.', { status: 404, headers });

export async function GET(_req: Request, context: { params: Promise<{ ticket: string }> }) {
  const env = publishLoginEnv();
  const master = env.PUBLISH_HANDOFF_SECRET;
  if (!site().showcase || env.SHOP_ENV === 'staging' || siteContactScope(env).active || !usableMaster(master)) return invalid();
  const key = await domainConnectReturnSite((await context.params).ticket, master);
  if (!key) return invalid();
  const row = (await boardRows(getD1())).find((entry) => entry.key === key && !entry.staging);
  if (!row || !(row.provisioned || stageFromBoard(row.key))) return invalid();
  // Only the board's hosted address can be a redirect destination. The provider's query is ignored.
  const address = new URL('/admin/domain?domain-connect=return', row.url);
  return new Response(null, { status: 303, headers: { ...headers, location: address.href } });
}
