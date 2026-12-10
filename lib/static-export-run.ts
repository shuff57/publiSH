// Makes the static copy of a site (lib/static-export.ts does the page work): fetches each public page and
// every style, font and photo it uses, rewrites them to point at each other, and returns the files for a zip.
// It fetches through functions it is given, so the owner's browser (same-origin, signed in, so a shop that
// is not live yet still shows its pages) and tests (a fake site) use the same code.
// Relative imports only.
import { assetFile, cssRefs, exportPaths, pageFile, pageRefs, prepareDoc, readmeText, relPath, rewriteDoc, sameSiteKey, serialize } from './static-export';
import type { ZipEntry } from './zip';

export interface RunDeps {
  /** "https://site.example": assets and links must be on this origin to be copied. */
  origin: string;
  siteName: string;
  /** A page's HTML, or null when it is not a normal page (a redirect, an error). */
  fetchPage(path: string): Promise<string | null>;
  /** An asset's bytes and content type ("/path?query"), or null when it could not be fetched. */
  fetchAsset(key: string): Promise<{ bytes: Uint8Array; type: string } | null>;
  parse(html: string): Document;
  now?: Date;
  onProgress?(message: string): void;
}

export interface StaticSite {
  entries: ZipEntry[];
  /** Pages copied, pages that could not be fetched, what each page lost, and files that could not be copied. */
  pages: string[];
  skipped: string[];
  notes: Record<string, string[]>;
  missing: string[];
}

const CONCURRENCY = 6;

/** An address written inside the style sheet at `sheet` ("/_next/static/css/a.css"), as "/path?query" on this site, or null. */
function cssKey(u: string, sheet: string, origin: string): string | null {
  if (/^(data|blob):/i.test(u.trim()) || u.trim().startsWith('#')) return null;
  try {
    const abs = new URL(u, `${origin}${sheet}`);
    return abs.origin === origin ? abs.pathname + abs.search : null;
  } catch {
    return null;
  }
}

async function inBatches<T>(items: T[], n: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += n) await Promise.all(items.slice(i, i + n).map(run));
}

export async function buildStaticSite(allPaths: readonly string[], deps: RunDeps): Promise<StaticSite> {
  const { paths, leftOut } = exportPaths(allPaths);
  const say = deps.onProgress ?? (() => {});
  const docs = new Map<string, Document>();
  const notes: Record<string, string[]> = {};
  const skipped: string[] = [];

  // 1. The pages, stripped down.
  let n = 0;
  await inBatches(paths, CONCURRENCY, async (path) => {
    const html = await deps.fetchPage(path).catch(() => null);
    say(`Pages ${++n} of ${paths.length}`);
    if (html === null) return void skipped.push(path);
    const doc = deps.parse(html);
    notes[path] = prepareDoc(doc).notes;
    docs.set(path, doc);
  });
  const pages = paths.filter((p) => docs.has(p));
  if (!pages.length) throw new Error('No page could be copied. Is the site reachable from this browser?');

  // 2. Every asset any page uses, and (for a style sheet) the fonts and pictures it uses in turn.
  const fetched = new Map<string, { bytes: Uint8Array; type: string; text?: string } | null>();
  let queue: string[] = [];
  const want = (key: string | null) => {
    if (key !== null && !fetched.has(key) && !queue.includes(key)) queue.push(key);
  };
  for (const doc of docs.values()) pageRefs(doc).forEach((r) => want(sameSiteKey(r.url, deps.origin)));
  let done = 0;
  while (queue.length) {
    const batch = queue;
    queue = [];
    await inBatches(batch, CONCURRENCY, async (key) => {
      const got = await deps.fetchAsset(key).catch(() => null);
      say(`Files ${++done}`);
      if (!got) return void fetched.set(key, null);
      const isCss = got.type.toLowerCase().startsWith('text/css');
      const text = isCss ? new TextDecoder().decode(got.bytes) : undefined;
      fetched.set(key, { ...got, text });
      if (text) for (const u of cssRefs(text).urls) want(cssKey(u, key, deps.origin));
    });
  }

  // 3. File names, then the style sheets rewritten to point at them.
  const files = new Map<string, string>();
  for (const [key, got] of fetched) if (got) files.set(key, assetFile(key, got.type));
  const missing = [...fetched].filter(([, v]) => v === null).map(([k]) => k);
  const entries: ZipEntry[] = [];
  for (const [key, got] of fetched) {
    if (!got) continue;
    const file = files.get(key)!;
    if (got.text !== undefined) {
      const css = cssRefs(got.text).rewrite((u) => {
        const k = cssKey(u, key, deps.origin);
        const target = k ? files.get(k) : undefined;
        return target ? relPath(file, target) : null;
      });
      entries.push({ name: file, body: css });
    } else entries.push({ name: file, body: got.bytes });
  }

  // 4. The pages, pointed at the copy.
  const pageSet = new Set(pages);
  for (const path of pages) {
    const doc = docs.get(path)!;
    const r = rewriteDoc(doc, { path, origin: deps.origin, pages: pageSet, resolve: (k) => files.get(k) ?? null });
    r.missing.forEach((m) => !missing.includes(m) && missing.push(m));
    entries.unshift({ name: pageFile(path), body: serialize(doc) });
  }

  const date = (deps.now ?? new Date()).toISOString().slice(0, 10);
  entries.push({ name: 'README.txt', body: readmeText({ siteName: deps.siteName, date, pages, leftOut, skipped, notes, missing }) });
  return { entries, pages, skipped, notes, missing };
}
