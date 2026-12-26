import { getD1 } from '@/lib/db';
import { marketBucket } from '@/lib/market-bucket';
import { sessionSignIn } from '@/lib/market-cards';
import { readShopPhoto } from '@/lib/market-shop-catalog';
import { marketShopEnabled, shopUuidValid } from '@/lib/market-shop-pilot';
import { site } from '@/lib/site';

const missing = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!site().showcase || !marketShopEnabled() || !shopUuidValid(id)) return missing();
  const db = getD1();
  const session = await sessionSignIn(db, req.headers.get('cookie'));
  const photo = await readShopPhoto(db, id, session?.email ?? null);
  if (!photo) return missing();
  const object = await marketBucket()?.get(photo.object_key);
  if (!object) return missing();
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
