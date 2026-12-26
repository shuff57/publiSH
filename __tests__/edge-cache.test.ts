import { describe, it, expect } from 'vitest';
import { isCacheableHomeRequest, withHomeCache, HOME_CACHE_TTL_SECONDS } from '@/lib/edge-cache';

const home = (init: RequestInit = {}, path = '/') =>
  new Request(`https://example.com${path}`, { ...init, headers: { accept: 'text/html', ...(init.headers as object) } });

function fakeStore() {
  const map = new Map<string, Response>();
  return {
    map,
    async match(r: Request) {
      return map.get(r.url)?.clone();
    },
    async put(r: Request, res: Response) {
      map.set(r.url, res);
    },
  };
}
const ctx = () => {
  const jobs: Promise<unknown>[] = [];
  return { jobs, waitUntil: (p: Promise<unknown>) => void jobs.push(p) };
};
const page = (body = '<html>home</html>', init: ResponseInit = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' }, ...init });

describe('isCacheableHomeRequest', () => {
  it('accepts an anonymous HTML GET of /', () => {
    expect(isCacheableHomeRequest(home())).toBe(true);
    expect(isCacheableHomeRequest(home({}, '/?utm_source=ig'))).toBe(true);
    expect(isCacheableHomeRequest(home({ headers: { cookie: 'ml_vid=abc; ml_sid=def' } }))).toBe(true);
  });
  it('rejects other paths, methods, RSC/prefetch, non-HTML and signed-in visitors', () => {
    expect(isCacheableHomeRequest(home({}, '/products'))).toBe(false);
    expect(isCacheableHomeRequest(home({ method: 'POST' }))).toBe(false);
    expect(isCacheableHomeRequest(home({ headers: { rsc: '1' } }))).toBe(false);
    expect(isCacheableHomeRequest(home({}, '/?_rsc=abc'))).toBe(false);
    expect(isCacheableHomeRequest(home({ headers: { 'next-router-prefetch': '1' } }))).toBe(false);
    expect(isCacheableHomeRequest(new Request('https://example.com/', { headers: { accept: 'application/json' } }))).toBe(false);
    expect(isCacheableHomeRequest(home({ headers: { cookie: 'authjs.session-token=x' } }))).toBe(false);
    expect(isCacheableHomeRequest(home({ headers: { cookie: 'a=1; __Secure-authjs.session-token=x' } }))).toBe(false);
  });
});

describe('withHomeCache', () => {
  it('bypasses existing copies and does not cache a scoped test page', async () => {
    const store = fakeStore();
    const c = ctx();
    await withHomeCache(home(), c, async () => page('old live form'), store);
    await Promise.all(c.jobs);
    const next = ctx();
    const res = await withHomeCache(home(), next, async () => page('sample form'), store, '', true);
    expect(await res.text()).toBe('sample form');
    expect(next.jobs).toEqual([]);
  });
  it('renders once, then serves hits without rendering', async () => {
    const store = fakeStore();
    const c = ctx();
    let renders = 0;
    const render = async () => (renders++, page());
    const first = await withHomeCache(home(), c, render, store);
    await Promise.all(c.jobs);
    expect(first.headers.get('x-edge-cache')).toBe('MISS');
    expect(await first.text()).toBe('<html>home</html>');
    const second = await withHomeCache(home({}, '/?utm=x'), c, render, store);
    expect(second.headers.get('x-edge-cache')).toBe('HIT');
    expect(second.headers.get('cache-control')).toContain('no-store');
    expect(await second.text()).toBe('<html>home</html>');
    expect(renders).toBe(1);
    expect([...store.map.values()][0].headers.get('cache-control')).toBe(`public, max-age=0, s-maxage=${HOME_CACHE_TTL_SECONDS}`);
  });
  it('never caches signed-in visitors, errors, non-HTML or responses that set cookies', async () => {
    for (const [req, res] of [
      [home({ headers: { cookie: 'authjs.session-token=x' } }), page()],
      [home(), page('oops', { status: 500 })],
      [home(), new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })],
      [home(), page('x', { headers: { 'content-type': 'text/html', 'set-cookie': 'a=1' } })],
    ] as const) {
      const store = fakeStore();
      const c = ctx();
      await withHomeCache(req, c, async () => res.clone(), store);
      await Promise.all(c.jobs);
      expect(store.map.size).toBe(0);
    }
  });
  it('falls back to rendering when the cache throws or is missing', async () => {
    const broken = { match: async () => { throw new Error('x'); }, put: async () => { throw new Error('y'); } };
    const out = await withHomeCache(home(), ctx(), async () => page(), broken);
    expect(await out.text()).toBe('<html>home</html>');
    const none = await withHomeCache(home(), ctx(), async () => page(), undefined);
    expect(none.status).toBe(200);
  });
});
