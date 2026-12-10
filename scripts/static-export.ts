#!/usr/bin/env tsx
/**
 * Makes the static copy of a PUBLIC site into a folder, with the same code the admin's "Download my website"
 * button runs in the owner's browser (lib/static-export-run.ts). For trying it and for checking what a site
 * gives, from a terminal. It fetches only public pages, with no sign-in.
 *
 *   npx tsx scripts/static-export.ts https://site.example ./out "Site name" / /maker /menus
 *
 * With no paths it reads the site's sitemap.xml (empty for a site that is not live: give the paths).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Window } from 'happy-dom';
import { buildStaticSite } from '../lib/static-export-run';

const [origin, out, name = 'Site', ...given] = process.argv.slice(2);
if (!origin || !out || !/^https?:\/\/[^/]+$/.test(origin)) {
  console.error('Usage: npx tsx scripts/static-export.ts https://site.example ./out "Site name" [/path ...]');
  process.exit(1);
}

async function main() {
  let paths = given;
  if (!paths.length) {
    const xml = await (await fetch(`${origin}/sitemap.xml`)).text();
    paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  }
  if (!paths.length) throw new Error('No paths: the sitemap is empty. Give them on the command line.');
  const window = new Window();
  const site = await buildStaticSite(paths, {
    origin,
    siteName: name,
    parse: (html) => new window.DOMParser().parseFromString(html, 'text/html') as unknown as Document,
    async fetchPage(path) {
      const res = await fetch(origin + path, { redirect: 'manual' });
      return res.status === 200 && (res.headers.get('content-type') ?? '').includes('text/html') ? res.text() : null;
    },
    async fetchAsset(key) {
      const res = await fetch(origin + key);
      return res.ok ? { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' } : null;
    },
    onProgress: () => {},
  });
  const root = resolve(out);
  rmSync(root, { recursive: true, force: true });
  for (const e of site.entries) {
    const file = join(root, e.name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof e.body === 'function' ? ((await e.body()) ?? '') : e.body);
  }
  console.log(`${site.pages.length} pages, ${site.entries.length - site.pages.length - 1} files -> ${root}`);
  if (site.skipped.length) console.log('Could not fetch:', site.skipped.join(', '));
  if (site.missing.length) console.log('Missing files:', site.missing.length, site.missing.slice(0, 5).join(' '));
  for (const [p, n] of Object.entries(site.notes)) if (n.length) console.log(`  ${p}: ${n.length} note(s)`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
