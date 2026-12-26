// A site's own icons (lib/sites.ts icons): files in its own uploads (/api/images/products/…), so they show on every
// host the site answers on. They take the place of the platform's default ones (app/icon.svg and app/favicon.ico, which
// are 4U3D's) and of publiSH's (on a site whose stage comes from the board). The Worker answers them at the site's own
// addresses (ICON_PATHS, custom-worker.js) with a sandboxed policy, and the page's <head> links those (app/layout.tsx).
//
// Runs in the Worker entry too, outside Next.js: no imports.

export interface SiteIcons {
  /** The icon (SVG), or the light one when there is a dark one too. */
  svg: string;
  /** The SVG for a dark browser bar. */
  svgDark?: string;
  /** The .ico, for browsers that ask for /favicon.ico. */
  ico?: string;
  /** The home-screen icon (PNG, 180×180). */
  apple?: string;
}

/** Only the site's own uploads: never another site, never a path that could leave them. */
const OWN_UPLOAD = /^\/api\/images\/products\/[a-z0-9][a-z0-9_./-]*$/i;
export const isOwnUpload = (p: unknown): p is string => typeof p === 'string' && OWN_UPLOAD.test(p) && !p.includes('..') && !p.includes('//');

/** Each slot takes one kind of file, so its answer's type follows from the name. */
const KIND: Record<keyof SiteIcons, RegExp> = { svg: /\.svg$/i, svgDark: /\.svg$/i, ico: /\.ico$/i, apple: /\.png$/i };
const fits = (k: keyof SiteIcons, p: unknown): p is string => isOwnUpload(p) && KIND[k].test(p);

/** The icons a site has, every path checked (none when any is not one of its own uploads of the right kind). */
export function siteIcons(cfg: { icons?: unknown }): SiteIcons | null {
  const i = cfg.icons as Partial<SiteIcons> | undefined;
  if (!i || typeof i !== 'object' || !fits('svg', i.svg)) return null;
  for (const k of ['svgDark', 'ico', 'apple'] as const) if (i[k] !== undefined && !fits(k, i[k])) return null;
  return { svg: i.svg, ...(i.svgDark ? { svgDark: i.svgDark } : {}), ...(i.ico ? { ico: i.ico } : {}), ...(i.apple ? { apple: i.apple } : {}) };
}

/** The site's own address for each icon: the page links these, never the upload's (custom-worker.js answers them). */
export const ICON_PATHS: Record<keyof SiteIcons, string> = { svg: '/icon.svg', svgDark: '/icon-dark.svg', ico: '/favicon.ico', apple: '/apple-touch-icon.png' };

const keyOf = (upload: string) => upload.slice('/api/images/'.length);

/** The upload's key in the site's bucket for one of ICON_PATHS, or null (then the platform's answers it). */
export function iconKeyFor(cfg: { icons?: unknown }, pathname: string): string | null {
  const i = siteIcons(cfg);
  if (!i) return null;
  const slot = (Object.keys(ICON_PATHS) as (keyof SiteIcons)[]).find((k) => ICON_PATHS[k] === pathname);
  const upload = slot ? i[slot] : undefined;
  return upload ? keyOf(upload) : null;
}

/** Every key the site's icons use in its bucket: in use, so the photo library never deletes them (lib/photo-library.ts). */
export function iconKeys(cfg: { icons?: unknown }): string[] {
  const i = siteIcons(cfg);
  return i ? Object.values(i).map(keyOf) : [];
}

/**
 * The headers for /icon.svg or /favicon.ico answered from the bucket (custom-worker.js), which skips Next.js and so its
 * security headers: the type from the name (never the stored one), no sniffing, and an SVG opened on its own runs nothing.
 */
export function iconHeaders(key: string): Record<string, string> {
  return {
    'content-type': /\.svg$/i.test(key) ? 'image/svg+xml' : /\.png$/i.test(key) ? 'image/png' : 'image/x-icon',
    'x-content-type-options': 'nosniff',
    'content-security-policy': SVG_CSP,
    'cache-control': 'public, max-age=86400',
  };
}

/** An SVG opened on its own: draws, runs nothing, loads nothing. */
export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

/**
 * Any upload (/api/images/…) answered as an SVG gets SVG_CSP and nosniff in place of the page's policy (custom-worker.js):
 * opened on its own it could otherwise run script on the site's origin. Decided by the answer's type, so an encoded
 * name (x%2Esvg) is caught too. Everything else passes untouched.
 */
export function sandboxSvgUpload(pathname: string, res: Response): Response {
  if (!pathname.startsWith('/api/images/') || !/svg/i.test(res.headers.get('content-type') ?? '')) return res;
  const headers = new Headers(res.headers);
  headers.set('content-security-policy', SVG_CSP);
  headers.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The page's <head> icons (Next.js Metadata.icons): the site's own addresses (ICON_PATHS), each one it has. */
export function iconsMetadata(i: SiteIcons) {
  const svg = i.svgDark
    ? [
        { url: ICON_PATHS.svg, type: 'image/svg+xml', media: '(prefers-color-scheme: light)' },
        { url: ICON_PATHS.svgDark, type: 'image/svg+xml', media: '(prefers-color-scheme: dark)' },
      ]
    : [{ url: ICON_PATHS.svg, type: 'image/svg+xml' }];
  return { icon: [...(i.ico ? [{ url: ICON_PATHS.ico, sizes: 'any' }] : []), ...svg], ...(i.apple ? { apple: ICON_PATHS.apple } : {}) };
}
