// Reading a response body without ever holding more than a set number of bytes. Read as a stream, so a server that
// sends no length (or a wrong one) can't make us hold more than `max` bytes of it. Imports nothing, so a Worker file
// (custom-worker.js) and a browser component can both use it.

/** The body as bytes, or null once it passes `max` bytes. */
export async function readCappedBytes(res: Response, max: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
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
  return all;
}

/** The body as text, or null once it passes `max` bytes. */
export async function readCapped(res: Response, max: number): Promise<string | null> {
  const bytes = await readCappedBytes(res, max);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}
