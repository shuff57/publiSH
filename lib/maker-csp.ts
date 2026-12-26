// A hosted shop's /maker page shows the pieces its maker helped make with other makers ("Made together",
// components/MadeTogether.tsx), with photos served by publiSH (lib/credit-photos.ts, a card's /makers/photo). So on that
// one page, img-src also allows publiSH's own origin: the live one, or publiSH's staging for a staging site (the
// TRIAL_STATUS_URL the site already asks publiSH at). Nothing else is widened, and never any https host. Added by the
// Worker (custom-worker.js), since the address is the deployed Worker's, not the build's. No imports (the Worker file).
const DEFAULT_PUBLISH = 'https://publish.lefthanddev.com';

/** publiSH's origin from the site's TRIAL_STATUS_URL; an address that isn't https falls back to the live one. */
export function publishOrigin(base: unknown): string {
  try {
    const u = new URL(typeof base === 'string' && base ? base : DEFAULT_PUBLISH);
    return u.protocol === 'https:' && !u.username && !u.password ? u.origin : DEFAULT_PUBLISH;
  } catch {
    return DEFAULT_PUBLISH;
  }
}

/** The /maker page's answer with publiSH's origin added to img-src; any other page as it was. */
export function withMakerPhotos(pathname: string, res: Response, base: string | undefined | null): Response {
  if (pathname.replace(/(.)\/$/, '$1') !== '/maker') return res;
  const csp = res.headers.get('content-security-policy');
  if (!csp) return res;
  const origin = publishOrigin(base);
  let added = false;
  const next = csp.replace(/(^|;\s*)img-src ([^;]*)/, (all, pre: string, v: string) => {
    if (v.split(/\s+/).includes(origin)) return all;
    added = true;
    return `${pre}img-src ${v.trim()} ${origin}`;
  });
  if (!added) return res;
  const out = new Response(res.body, res);
  out.headers.set('content-security-policy', next);
  return out;
}
