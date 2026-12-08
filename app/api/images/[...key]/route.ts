import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getR2Bucket } from '@/lib/r2';
import { widthParam } from '@/lib/image-widths';

/** Cloudflare's Images binding ("IMG" in wrangler.toml). Missing under next dev and in tests. */
interface ImagesBinding {
  input(stream: ReadableStream): {
    transform(t: { width: number; fit?: 'scale-down' }): {
      output(o: { format: 'image/webp'; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

function imagesBinding(): ImagesBinding | null {
  try {
    return ((getCloudflareContext().env as unknown as { IMG?: ImagesBinding }).IMG) ?? null;
  } catch {
    return null;
  }
}

// Serves uploaded images straight from the R2 bucket, which has no public
// access of its own. R2_PUBLIC_URL points at this route's base path.
const ALLOWED_PREFIXES = ['products/'];

// Keys are timestamped and never overwritten, so a cached copy never goes stale.
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

export async function GET(req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const { key: parts } = await params;
  const key = parts.map(decodeURIComponent).join('/');

  if (key.includes('..') || !ALLOWED_PREFIXES.some((p) => key.startsWith(p))) {
    return new Response('Not found', { status: 404 });
  }

  // Videos (a hero's moving photo): served in byte ranges, which iPhone Safari needs to play them.
  if (/\.(mp4|webm)$/i.test(key)) return videoResponse(req, key);

  // Edge cache first: a hit skips the R2 read and the body copy. Cache API is
  // absent under `next dev`/vitest, so every use is guarded.
  const edgeCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(new URL(req.url).toString(), { method: 'GET' });
  if (edgeCache) {
    const hit = await edgeCache.match(cacheKey);
    if (hit) return hit;
  }

  // Pass the ETag as a plain value: the local dev proxy cannot serialize a Headers object.
  const inm = req.headers.get('if-none-match')?.replace(/^W\//, '').replace(/"/g, '');
  const object = await getR2Bucket().get(key, inm ? { onlyIf: { etagDoesNotMatch: inm } } : undefined);
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  headers.set('Content-Type', object.httpMetadata?.contentType ?? 'application/octet-stream');
  headers.set('Cache-Control', CACHE_CONTROL);
  headers.set('ETag', object.httpEtag);

  // onlyIf matched (If-None-Match): R2 returns metadata only, no body.
  if (!('body' in object)) return new Response(null, { status: 304, headers });

  let res = new Response(object.body, { headers });

  // ?w= (one of IMAGE_WIDTHS): a resized WebP. Any failure, including the Free plan's monthly
  // limit (error 9422), serves the original instead, so a photo never goes missing.
  const width = widthParam(new URL(req.url).searchParams.get('w'));
  const images = width ? imagesBinding() : null;
  if (width && images) {
    const original = res;
    try {
      const out = await images.input(original.clone().body!).transform({ width, fit: 'scale-down' }).output({ format: 'image/webp', quality: 82 });
      const resized = out.response();
      const h = new Headers(headers);
      h.set('Content-Type', 'image/webp');
      res = new Response(resized.body, { headers: h });
      original.body?.cancel().catch(() => {});
    } catch (err) {
      console.error('[images] resize failed, serving the original', key, width, err instanceof Error ? err.message : err);
      res = original;
    }
  }

  if (edgeCache) {
    try {
      getCloudflareContext().ctx.waitUntil(edgeCache.put(cacheKey, res.clone()));
    } catch {
      // No request context (tests/dev): skip caching.
    }
  }
  return res;
}

/** One video from R2, whole or the byte range asked for (206 Partial Content). */
async function videoResponse(req: Request, key: string): Promise<Response> {
  const range = req.headers.get('range');
  const object = await getR2Bucket().get(key, range ? { range: req.headers } : undefined);
  if (!object || !('body' in object)) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  headers.set('Content-Type', object.httpMetadata?.contentType ?? (key.endsWith('.webm') ? 'video/webm' : 'video/mp4'));
  headers.set('Cache-Control', CACHE_CONTROL);
  headers.set('ETag', object.httpEtag);
  headers.set('Accept-Ranges', 'bytes');
  const r = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && r) {
    const length = r.suffix ?? r.length ?? object.size;
    const offset = r.suffix !== undefined ? object.size - r.suffix : (r.offset ?? 0);
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('Content-Length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(object.body, { headers });
}
