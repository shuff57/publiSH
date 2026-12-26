import { NextResponse } from 'next/server';

/**
 * Refuses a request body before it is read: one with no Content-Length (411), or one larger than `max` bytes (413).
 * Reading a form or a file buffers the whole body, so the size is checked from the header first.
 */
export function bodyTooBig(req: Request, max: number): NextResponse | null {
  const raw = req.headers.get('content-length');
  if (raw === null || !/^\d+$/.test(raw.trim())) return NextResponse.json({ success: false, error: 'Send the size of the upload.' }, { status: 411 });
  const most = max >= 1024 * 1024 ? `${Math.floor(max / 1024 / 1024)} MB` : `${Math.floor(max / 1024)} KB`;
  if (Number(raw) > max) return NextResponse.json({ success: false, error: `That is too large (at most ${most}).` }, { status: 413 });
  return null;
}

export type Capped = { ok: true; text: string } | { ok: false; why: 'too_big' | 'unreadable' };

/**
 * A request's or a response's body as text, read with a byte cap: too_big as soon as more than `max` bytes have come in
 * (the rest is not read), unreadable when the stream fails. A Content-Length over `max` is refused before reading; one
 * that is missing (a chunked body) or lies is still held to `max`, so nothing larger is ever buffered.
 */
export async function readCapped(r: Request | Response, max: number): Promise<Capped> {
  const declared = r.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > max) return { ok: false, why: 'too_big' };
  if (!r.body) return { ok: true, text: '' };
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return { ok: false, why: 'too_big' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, why: 'unreadable' };
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(all) };
}
