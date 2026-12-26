// Bing (and the other IndexNow search engines) hear about a page as soon as it is published
// (decided 2026-12-08), with no account: the site proves the pings are its own by serving its key at
// /indexnow.txt. Only for a site open to search (lib/sitemap.ts openToSearch); never blocks Publish.
// Sends only public page addresses.
import { createHash } from 'node:crypto';
import { openToSearch } from './sitemap';
import { siteOrigin } from './page-meta';
import { site } from './site';
import { stableSiteKey } from './sites';

/** The site's IndexNow key: public by design (it is served at /indexnow.txt), fixed per site. */
export function indexNowKey(siteKey = site().key): string {
  return createHash('sha256').update(`publiSH indexnow ${stableSiteKey(siteKey)}`).digest('hex').slice(0, 32);
}

export function indexNowBody(origin: string, key: string, paths: string[]) {
  return { host: new URL(origin).host, key, keyLocation: `${origin}/indexnow.txt`, urlList: [...new Set(paths)].map((p) => `${origin}${p}`) };
}

/** Tells IndexNow that these pages changed. Quietly does nothing off a live production site. */
export async function pingIndexNow(db: D1Database, paths: string[], doFetch: typeof fetch = fetch): Promise<boolean> {
  try {
    if (!paths.length || !(await openToSearch(db))) return false;
    const r = await doFetch('https://api.indexnow.org/IndexNow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(indexNowBody(siteOrigin(), indexNowKey(), paths)),
    });
    return r.ok;
  } catch (err) {
    console.error('[indexnow] ping failed', err);
    return false;
  }
}
