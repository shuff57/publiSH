// What's new videos answer byte-range requests (iPhone Safari needs 206 to play an MP4).
import { describe, expect, it } from 'vitest';
import { assetWithRange } from '@/lib/asset-range';

const file = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256));
const assets = {
  fetch: async (req: Request) =>
    new URL(req.url).pathname === '/whats-new/a.mp4'
      ? new Response(file, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '1000' } })
      : new Response('nope', { status: 404 }),
};
const get = (path: string, range?: string, method = 'GET') =>
  assetWithRange(new Request(`https://x.test${path}`, { method, headers: range ? { Range: range } : {} }), assets);

describe('assetWithRange', () => {
  it('leaves every other path to the app', async () => {
    expect(await get('/piece/x')).toBeNull();
    expect(await get('/whats-new/a.mp4', undefined, 'POST')).toBeNull();
  });

  it('answers a range with 206 and exactly those bytes', async () => {
    const r = (await get('/whats-new/a.mp4', 'bytes=0-1'))!;
    expect(r.status).toBe(206);
    expect(r.headers.get('Content-Range')).toBe('bytes 0-1/1000');
    expect(r.headers.get('Content-Type')).toBe('video/mp4');
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([0, 1]);
    const tail = (await get('/whats-new/a.mp4', 'bytes=-10'))!;
    expect(tail.headers.get('Content-Range')).toBe('bytes 990-999/1000');
    const open = (await get('/whats-new/a.mp4', 'bytes=900-'))!;
    expect((await open.arrayBuffer()).byteLength).toBe(100);
  });

  it('the whole file without a range, 416 past the end, and 404 passes through', async () => {
    const whole = (await get('/whats-new/a.mp4'))!;
    expect(whole.status).toBe(200);
    expect(whole.headers.get('Accept-Ranges')).toBe('bytes');
    expect((await get('/whats-new/a.mp4', 'bytes=5000-'))!.status).toBe(416);
    expect((await get('/whats-new/missing.mp4'))!.status).toBe(404);
  });
});
