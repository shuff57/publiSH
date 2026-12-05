// Resized photos: the loader asks for an allowed width, and /api/images resizes through the Images
// binding when it exists, falling back to the original on any failure (e.g. the Free plan limit).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import imageLoader from '@/lib/image-loader';
import { IMAGE_WIDTHS, pickWidth, widthParam } from '@/lib/image-widths';

let env: Record<string, unknown> = {};
const object = () => ({
  body: new Response('ORIGINAL-BYTES').body,
  httpEtag: '"e1"',
  httpMetadata: { contentType: 'image/webp' },
});
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env, ctx: { waitUntil() {} } }) }));
vi.mock('@/lib/r2', () => ({ getR2Bucket: () => ({ get: async () => object() }) }));

const { GET } = await import('@/app/api/images/[...key]/route');
const get = (url: string) => GET(new Request(url), { params: Promise.resolve({ key: ['products', 'star', 'a.webp'] }) });

describe('image widths', () => {
  it('picks the smallest allowed width that covers the request, else the original', () => {
    expect(pickWidth(300)).toBe(384);
    expect(pickWidth(640)).toBe(768);
    expect(pickWidth(1080)).toBe(1200);
    expect(pickWidth(1920)).toBeNull();
    expect(widthParam('768')).toBe(768);
    expect(widthParam('500')).toBeNull();
    expect(widthParam(null)).toBeNull();
  });
  it('the loader only resizes uploaded photos', () => {
    expect(imageLoader({ src: '/api/images/products/a.webp', width: 640 })).toBe('/api/images/products/a.webp?w=768');
    expect(imageLoader({ src: '/api/images/products/a.webp', width: 3840 })).toBe('/api/images/products/a.webp');
    expect(imageLoader({ src: '/placeholders/a.jpg', width: 640 })).toBe('/placeholders/a.jpg?w=640');
    expect(IMAGE_WIDTHS.length).toBeLessThanOrEqual(4); // budget: 5,000 unique transformations a month
  });
});

describe('/api/images resizing', () => {
  beforeEach(() => {
    env = {};
  });

  it('serves the original without ?w= or without the binding', async () => {
    expect(await (await get('http://x/api/images/products/star/a.webp')).text()).toBe('ORIGINAL-BYTES');
    expect(await (await get('http://x/api/images/products/star/a.webp?w=768')).text()).toBe('ORIGINAL-BYTES');
  });

  it('resizes to an allowed width as WebP', async () => {
    const transform = vi.fn();
    env.IMG = {
      input: () => ({
        transform: (t: unknown) => {
          transform(t);
          return { output: async () => ({ response: () => new Response('SMALL') }) };
        },
      }),
    };
    const res = await get('http://x/api/images/products/star/a.webp?w=384');
    expect(await res.text()).toBe('SMALL');
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(transform).toHaveBeenCalledWith({ width: 384, fit: 'scale-down' });
    // A width outside the list is never sent to the binding (each one would be a billed transformation).
    transform.mockClear();
    expect(await (await get('http://x/api/images/products/star/a.webp?w=500')).text()).toBe('ORIGINAL-BYTES');
    expect(transform).not.toHaveBeenCalled();
  });

  it('falls back to the original when the binding fails (e.g. monthly limit, error 9422)', async () => {
    env.IMG = { input: () => ({ transform: () => ({ output: async () => { throw new Error('9422'); } }) }) };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await (await get('http://x/api/images/products/star/a.webp?w=768')).text()).toBe('ORIGINAL-BYTES');
    spy.mockRestore();
  });
});
