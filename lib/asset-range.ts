// Byte ranges for the What's new videos (public/whats-new). Cloudflare's static assets return the whole
// file to a Range request, and iPhone Safari will not play an MP4 without 206 Partial Content, so these
// paths run through the Worker first (wrangler.toml run_worker_first) and are answered here.
// Runs outside Next.js (custom-worker.js): no '@/' imports.

interface Assets {
  fetch(req: Request): Promise<Response>;
}

export const RANGE_PREFIX = '/whats-new/';

/** null when the request is not for a What's new file (the caller carries on as usual). */
export async function assetWithRange(request: Request, assets: Assets | undefined): Promise<Response | null> {
  const url = new URL(request.url);
  if (!assets || !url.pathname.startsWith(RANGE_PREFIX) || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const res = await assets.fetch(new Request(url.toString(), { method: 'GET' }));
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set('Accept-Ranges', 'bytes');
  const range = request.headers.get('range');
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (!m) return new Response(request.method === 'HEAD' ? null : res.body, { status: 200, headers });

  const body = new Uint8Array(await res.arrayBuffer());
  const size = body.byteLength;
  let start: number;
  let end: number;
  if (m[1] === '') {
    // "bytes=-500": the last 500 bytes.
    const n = Number(m[2]);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!(start <= end) || start >= size) {
    headers.set('Content-Range', `bytes */${size}`);
    headers.delete('Content-Length');
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(request.method === 'HEAD' ? null : body.slice(start, end + 1), { status: 206, headers });
}
