import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { BOT } from '@/lib/page-views';
import { tryKey } from '@/lib/try-render';
import { MAX_CLICK_BYTES, readClickToken, recordTryClick } from '@/lib/try-tests';

// POST /api/try/click  body: a click token (text): a page load of a try-it test had a click on a link or a button
// (lib/try-tests.ts, components/site-sections/TryClick.tsx). Counted once per page load at most, and never more than the
// day's page loads for that version. Nothing about the visitor is read or kept: no cookie is set, and the browser
// string is only checked against the bot list (lib/page-views.ts), never stored. There is no per-IP limit on purpose:
// that would mean reading the IP. The cap on clicks is what stops made-up ones.
const done = (status = 204) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });

/** The body as text, or null when it is longer than `max` bytes (read no further than that). */
async function readCapped(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return done(403);
  const body = await readCapped(req, MAX_CLICK_BYTES);
  if (body === null) return done(413);
  // A bot or a prefetch is answered the same, and not counted.
  if (BOT.test(req.headers.get('user-agent') ?? '')) return done();
  if (req.headers.get('purpose') === 'prefetch' || req.headers.get('sec-purpose')?.includes('prefetch')) return done();
  const key = await tryKey();
  if (!key) return done();
  const token = await readClickToken(key, body.trim());
  if (!token) return done(400);
  try {
    await recordTryClick(getD1(), token);
  } catch (err) {
    console.error('[try] click not counted', (err as Error)?.name ?? 'error');
  }
  return done();
}
