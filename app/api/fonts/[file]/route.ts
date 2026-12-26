import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getR2Bucket } from '@/lib/r2';
import { FONT_FILE, FONT_PREFIX, FONT_TYPES, formatOfFile } from '@/lib/font-files';

// A site's own font (lib/font-files.ts), served from this site so the page's font-src 'self' covers it.
//
// Fonts can be removed (for licence reasons too), so a copy is never trusted on its own: the edge cache holds the
// file, but every hit first asks the bucket whether it is still there (a metadata-only head, no body), and a font
// that is gone is dropped from the cache and answers 404. Browsers keep a copy for a day and then ask again with its
// ETag, which gets a 304 from a warm cache as well as from the bucket.
const HEADERS = (contentType: string, etag: string) => ({
  // Our own type for the format, never one stored with the file.
  'Content-Type': contentType,
  'Cache-Control': 'public, max-age=86400',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  ETag: etag,
});

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const format = FONT_FILE.test(file) ? formatOfFile(file) : null;
  if (!format) return new Response('Not found', { status: 404 });

  // The Cache API is absent under `next dev` and in tests, so every use is guarded.
  const edgeCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(new URL(req.url).toString(), { method: 'GET' });
  const inm = req.headers.get('if-none-match')?.replace(/^W\//, '').replace(/"/g, '');
  if (edgeCache) {
    const hit = await edgeCache.match(cacheKey);
    if (hit) {
      // Still in the bucket? If not, the cached copy goes too. A bucket that can't answer right now (head throws)
      // says nothing about the font: the cached copy is served.
      let gone = false;
      try {
        gone = !(await getR2Bucket().head(`${FONT_PREFIX}${file}`));
      } catch {
        gone = false;
      }
      if (gone) {
        await edgeCache.delete(cacheKey).catch(() => false);
        return new Response('Not found', { status: 404 });
      }
      // The browser has this copy already: the cache's stored 200 isn't the answer, a 304 is.
      const etag = hit.headers.get('etag')?.replace(/^W\//, '').replace(/"/g, '');
      if (inm && etag && inm === etag) return new Response(null, { status: 304, headers: HEADERS(FONT_TYPES[format].contentType, hit.headers.get('etag')!) });
      return hit;
    }
  }

  const object = await getR2Bucket()
    .get(`${FONT_PREFIX}${file}`, inm ? { onlyIf: { etagDoesNotMatch: inm } } : undefined)
    .catch(() => null);
  if (!object) return new Response('Not found', { status: 404 });
  const headers = HEADERS(FONT_TYPES[format].contentType, object.httpEtag);
  // onlyIf matched (If-None-Match): R2 returns the metadata only.
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  const res = new Response(object.body, { headers });
  if (edgeCache) {
    try {
      getCloudflareContext().ctx.waitUntil(edgeCache.put(cacheKey, res.clone()));
    } catch {
      // No Worker context (a plain Node run): the response still goes out.
    }
  }
  return res;
}
