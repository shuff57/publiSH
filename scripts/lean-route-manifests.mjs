// Run after `next build` (package.json "build"). Next's webpack build lists every client component in the app in each
// route's client-reference manifest, API routes included. An API route renders no React, but its copy still ships in
// the Worker: 24 MB of a 53 MB handler, which answered half of concurrent requests with error 1102. This empties the
// mappings in the `route` manifests only; each page's manifest stays as Next wrote it, and Next reads them per route.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAME = 'route_client-reference-manifest.js';

/** The file's text with every mapping but moduleLoading emptied. Throws when Next's format is not the one expected. */
export function leanManifest(source) {
  const at = source.match(/globalThis\.__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]\s*=\s*/);
  if (!at) throw new Error('no __RSC_MANIFEST entry');
  const head = source.slice(0, at.index + at[0].length);
  const manifest = JSON.parse(source.slice(head.length).trim().replace(/;$/, ''));
  if (!manifest.clientModules) throw new Error('no clientModules');
  const lean = Object.fromEntries(Object.entries(manifest).map(([key, value]) => [key, key === 'moduleLoading' ? value : {}]));
  return `${head}${JSON.stringify(lean)};`;
}

function* routeManifests(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* routeManifests(path);
    else if (entry.name === NAME) yield path;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let files = 0;
  let saved = 0;
  // OpenNext bundles from the standalone copy.
  for (const dir of ['.next/server/app', '.next/standalone/.next/server/app'].filter((d) => existsSync(d))) {
    for (const path of routeManifests(dir)) {
      const source = readFileSync(path, 'utf8');
      let lean;
      try {
        lean = leanManifest(source);
      } catch (error) {
        console.error(`[lean-route-manifests] ${path}: ${error.message}`);
        process.exit(1);
      }
      writeFileSync(path, lean);
      files++;
      saved += source.length - lean.length;
    }
  }
  console.log(`[lean-route-manifests] emptied ${files} API route manifests, ${(saved / 1e6).toFixed(1)} MB`);
}
