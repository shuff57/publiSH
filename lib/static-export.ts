// "Take your site with you" as a website: every public page as plain HTML, with its styles, fonts and
// photos, that opens from a folder or any static host (decided 2026-12-09). This file is the pure part:
// it works on a DOM `Document` (the owner's browser in production, happy-dom in tests) and never fetches
// anything itself; lib/static-export-run.ts does the fetching.
//
// What changes on a page, and why:
//   - Scripts, preloads, dialogs, canonical and share-picture tags go. The page's own scripts need publiSH
//     behind them, and a copied canonical or noindex would point at the wrong place.
//   - Anything that needs publiSH (forms, the contact embed, buy buttons) becomes a plain note, so nothing
//     looks broken or silently does nothing. The README lists every page that has one.
//   - Links to pages that are not in the copy (cart, account, the policies, the admin) are removed.
//   - Photos, fonts and styles are copied into assets/ and every address becomes a relative one.
//   - One small script of ours keeps the phone menu working (it opens the panel the button points at).
// Policy pages (privacy, terms, shipping, returns, accessibility) are left out on purpose: they describe how
// publiSH's shop, accounts and email behave, which is not true on the owner's own host.
//
// No imports: the owner's browser loads this.

/** Pages the export leaves out (their wording is about publiSH's shop and mail). */
export const LEFT_OUT = ['/shipping', '/returns', '/terms', '/privacy', '/accessibility'] as const;

/** The pages to copy from a site's public address list. */
export function exportPaths(all: readonly string[]): { paths: string[]; leftOut: string[] } {
  const out = new Set<string>(LEFT_OUT);
  return { paths: all.filter((p) => !out.has(p)), leftOut: all.filter((p) => out.has(p)) };
}

/** Where a page lives in the zip: "/" is index.html, "/menus/winter" is menus/winter/index.html. */
export const pageFile = (path: string) => (path === '/' ? 'index.html' : `${path.replace(/^\/+|\/+$/g, '')}/index.html`);

const dirOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');

/** The relative address of `to` as seen from the file `from` (both zip paths, no leading slash). */
export function relPath(from: string, to: string): string {
  const a = dirOf(from) ? dirOf(from).split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return '../'.repeat(a.length - i) + b.slice(i).join('/');
}

// ── Assets ───────────────────────────────────────────────────────────────────────────────────────

const EXT_BY_TYPE: Record<string, string> = {
  'image/webp': 'webp', 'image/avif': 'avif', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/svg+xml': 'svg',
  'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'font/otf': 'otf',
  'application/font-woff2': 'woff2', 'application/font-woff': 'woff', 'text/css': 'css', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3',
};

/** FNV-1a, 8 hex digits: a short stable tag so two photos with the same name never share a file. */
function tag(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The file an asset gets in the zip, from its address ("/path?query") and its content type. */
export function assetFile(key: string, contentType: string): string {
  const type = contentType.split(';')[0].trim().toLowerCase();
  const [pathPart] = key.split('?');
  const base = (pathPart.split('/').pop() ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const urlExt = /\.([A-Za-z0-9]{1,5})$/.exec(pathPart)?.[1]?.toLowerCase();
  const ext = EXT_BY_TYPE[type] ?? urlExt ?? 'bin';
  const dir = ext === 'css' ? 'css' : /^(woff2?|ttf|otf)$/.test(ext) ? 'fonts' : /^(mp4|webm|mp3)$/.test(ext) ? 'media' : /^(webp|avif|png|jpg|gif|svg|ico)$/.test(ext) ? 'img' : 'files';
  const name = (base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'file');
  return `assets/${dir}/${name}-${tag(key)}.${ext}`;
}

/** An address on this site as "/path?query", or null for another site, a data: URL or a bare #fragment. */
export function sameSiteKey(url: string, origin: string): string | null {
  const u = url.trim();
  if (!u || u.startsWith('#') || /^(data|blob|mailto|tel|javascript):/i.test(u)) return null;
  try {
    const parsed = new URL(u, `${origin}/`);
    return parsed.origin === origin ? parsed.pathname + parsed.search : null;
  } catch {
    return null;
  }
}

export interface Ref {
  /** The address as written in the page. */
  url: string;
  /** Changes it. */
  set(next: string): void;
}

const URL_IN_CSS = /url\(\s*(['"]?)([^'")]+?)\1\s*\)|@import\s+(['"])([^'"]+)\3/g;

/** Every address inside a piece of CSS, with a way to rewrite each. */
export function cssRefs(css: string): { urls: string[]; rewrite(map: (url: string) => string | null): string } {
  const urls: string[] = [];
  css.replace(URL_IN_CSS, (_m, _q, u, _q2, imp) => {
    urls.push(u ?? imp);
    return '';
  });
  return {
    urls,
    rewrite: (map) =>
      css.replace(URL_IN_CSS, (m, q, u, q2, imp) => {
        const next = map(u ?? imp);
        if (next === null) return m;
        return u !== undefined ? `url(${q || '"'}${next}${q || '"'})` : `@import ${q2}${next}${q2}`;
      }),
  };
}

/** srcset: "a.webp 384w, b.webp 640w" as candidates. */
function srcsetRefs(value: string): { url: string; desc: string }[] {
  return value
    .split(/,\s+/)
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const [url, ...rest] = c.split(/\s+/);
      return { url, desc: rest.join(' ') };
    });
}

/** The one picture to keep from a srcset: the widest up to 1200 px, else the narrowest wider than that. */
export function pickCandidate(cands: { url: string; desc: string }[]): string | null {
  const sized = cands.map((c) => ({ url: c.url, w: /^(\d+)w$/.exec(c.desc)?.[1] ? Number(/^(\d+)w$/.exec(c.desc)![1]) : 0 })).filter((c) => c.url);
  if (!sized.length) return null;
  const within = sized.filter((c) => c.w > 0 && c.w <= 1200).sort((a, b) => b.w - a.w);
  if (within.length) return within[0].url;
  const wider = sized.filter((c) => c.w > 1200).sort((a, b) => a.w - b.w);
  return (wider[0] ?? sized[0]).url;
}

/** Every asset address a (prepared) page uses, each with a setter. */
export function pageRefs(doc: Document): Ref[] {
  const refs: Ref[] = [];
  const attr = (el: Element, name: string) => {
    const v = el.getAttribute(name);
    if (v) refs.push({ url: v, set: (n) => el.setAttribute(name, n) });
  };
  doc.querySelectorAll('link[rel~="stylesheet"], link[rel~="icon"], link[rel~="apple-touch-icon"], link[rel~="shortcut"]').forEach((el) => attr(el, 'href'));
  doc.querySelectorAll('img, source, video, audio').forEach((el) => {
    attr(el, 'src');
    attr(el, 'poster');
    const set = el.getAttribute('srcset');
    if (set) {
      const cands = srcsetRefs(set);
      cands.forEach((c) => refs.push({ url: c.url, set: (n) => { c.url = n; el.setAttribute('srcset', cands.map((x) => `${x.url}${x.desc ? ` ${x.desc}` : ''}`).join(', ')); } }));
    }
  });
  doc.querySelectorAll('[style*="url("]').forEach((el) => {
    const css = el.getAttribute('style') ?? '';
    const c = cssRefs(css);
    c.urls.forEach((u) => refs.push({ url: u, set: (n) => el.setAttribute('style', cssRefs(el.getAttribute('style') ?? '').rewrite((x) => (x === u ? n : null))) }));
  });
  doc.querySelectorAll('style').forEach((el) => {
    const c = cssRefs(el.textContent ?? '');
    c.urls.forEach((u) => refs.push({ url: u, set: (n) => { el.textContent = cssRefs(el.textContent ?? '').rewrite((x) => (x === u ? n : null)); } }));
  });
  return refs;
}

// ── A page ───────────────────────────────────────────────────────────────────────────────────────

/** Internal addresses that never come with the copy (the shop's own machinery). */
const NEVER = /^\/(admin|api|builder|account|cart|checkout|login|signup|forgot-password|reset-password|orders|p|review|booking|offline)(\/|$)/;

const NOTE_STYLE =
  '.export-note{margin:1rem 0;padding:1rem 1.25rem;border:1px dashed currentColor;border-radius:8px;font:inherit;font-size:.95em;opacity:.85}';

/** A tiny script of ours: a button with aria-controls opens and closes the panel it points at (the phone menu). */
const MENU_SCRIPT =
  "document.querySelectorAll('button[aria-controls]').forEach(function(b){b.addEventListener('click',function(){var t=document.getElementById(b.getAttribute('aria-controls'));if(!t)return;var o=b.getAttribute('aria-expanded')!=='true';b.setAttribute('aria-expanded',String(o));t.hidden=!o;t.setAttribute('data-open',String(o));});});document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;document.querySelectorAll('button[aria-controls][aria-expanded=true]').forEach(function(b){b.click();});});";

export interface Prepared {
  /** What this page needed the live site for, in words (the README lists them). */
  notes: string[];
}

function note(doc: Document, el: Element, text: string, notes: string[]) {
  const n = doc.createElement('div');
  n.className = 'export-note';
  n.setAttribute('role', 'note');
  n.textContent = text;
  el.replaceWith(n);
  notes.push(text);
}

/**
 * Streaming: the server may send a placeholder (<template id="B:0">) and, later, the real content
 * (<div hidden id="S:0">) that a script swaps in. With the scripts gone nothing would swap, so do it here.
 */
function resolveStreaming(doc: Document) {
  doc.querySelectorAll('template[id^="B:"]').forEach((tpl) => {
    const num = tpl.id.slice(2);
    const real = doc.getElementById(`S:${num}`);
    if (!real) return;
    // The placeholder is the template plus the fallback after it, up to the closing <!--/$--> comment.
    let node: ChildNode | null = tpl.nextSibling;
    while (node && !(node.nodeType === 8 && (node as Comment).data === '/$')) {
      const next: ChildNode | null = node.nextSibling;
      node.remove();
      node = next;
    }
    while (real.firstChild) tpl.parentNode?.insertBefore(real.firstChild, tpl);
    real.remove();
    tpl.remove();
  });
}

/** Strips a parsed page down to what belongs in the copy. Changes `doc`. */
export function prepareDoc(doc: Document): Prepared {
  const notes: string[] = [];
  resolveStreaming(doc);
  doc.querySelectorAll('script, noscript, dialog, next-route-announcer, style[data-next-hide-fouc]').forEach((el) => el.remove());
  doc.querySelectorAll('link[rel~="preload"], link[rel~="modulepreload"], link[rel~="prefetch"], link[rel~="preconnect"], link[rel~="dns-prefetch"], link[rel~="manifest"], link[rel~="canonical"], link[rel~="alternate"]').forEach((el) => el.remove());
  doc.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"], meta[name="robots"], meta[name="googlebot"], meta[name="next-size-adjust"], meta[name="generator"]').forEach((el) => el.remove());

  // One picture, one file: the page offers a picture at many widths (srcset) so phones fetch less; a copy
  // keeps one of them, so it is not several times the size of the site.
  doc.querySelectorAll('img[srcset], source[srcset]').forEach((el) => {
    const best = pickCandidate(srcsetRefs(el.getAttribute('srcset') ?? ''));
    el.removeAttribute('sizes');
    if (!best) return el.removeAttribute('srcset');
    if (el.tagName === 'IMG') {
      el.setAttribute('src', best);
      el.removeAttribute('srcset');
    } else el.setAttribute('srcset', best);
  });

  // A preview site's own chrome ("Preview", "Try the editor", the dimmed cart links): not part of the site.
  doc.querySelectorAll('[class*="PreviewGuard_"]').forEach((el) => el.remove());
  doc.querySelectorAll('style').forEach((el) => {
    if ((el.textContent ?? '').includes('cursor:help')) el.remove();
  });

  // Things that need publiSH behind them.
  doc.querySelectorAll('[data-lhd-contact]').forEach((el) => note(doc, el, 'The contact form needs a server. Add your own form service here, or an email link.', notes));
  doc.querySelectorAll('[data-needs-server]').forEach((el) => {
    const what = el.getAttribute('data-needs-server');
    note(doc, el, what === 'order' ? 'Ordering needs a server. Add your own order form, shop or email link here.' : 'This part needs a server. Add your own here.', notes);
  });
  doc.querySelectorAll('form').forEach((el) => note(doc, el, 'This form needs a server. Add your own form service here.', notes));
  doc.querySelectorAll('iframe').forEach((el) => note(doc, el, 'An embedded frame was here. Add it again if you still need it.', notes));

  const style = doc.createElement('style');
  style.textContent = NOTE_STYLE;
  doc.head.appendChild(style);
  const script = doc.createElement('script');
  script.textContent = MENU_SCRIPT;
  doc.body.appendChild(script);
  return { notes };
}

export interface RewriteOptions {
  /** This page's address ("/menus/winter"). */
  path: string;
  /** "https://site.example" */
  origin: string;
  /** Every page that is in the copy. */
  pages: ReadonlySet<string>;
  /** The zip file an asset address ("/path?query") was saved as, or null when it could not be fetched. */
  resolve(key: string): string | null;
}

/** Points a prepared page at the copy: assets in assets/, pages as index.html, everything relative. */
export function rewriteDoc(doc: Document, o: RewriteOptions): { missing: string[] } {
  const from = pageFile(o.path);
  const missing: string[] = [];
  doc.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#') || /^(mailto|tel):/i.test(href)) return;
    const key = sameSiteKey(href, o.origin);
    if (key === null) return; // another website: left as it is
    const [pathOnly] = key.split('?');
    let path = pathOnly.length > 1 ? pathOnly.replace(/\/+$/, '') : pathOnly;
    // A drop shop's pieces are in the copy at /product/<slug>; links that still say /piece/ go there, as on the site.
    const product = path.replace(/^\/piece\//, '/product/');
    if (!o.pages.has(path) && o.pages.has(product)) path = product;
    const hash = href.includes('#') ? `#${href.split('#').slice(1).join('#')}` : '';
    if (!NEVER.test(path) && o.pages.has(path)) {
      a.setAttribute('href', relPath(from, pageFile(path)) + hash);
    } else {
      // A page that is not in the copy: a dead link is worse than none.
      a.remove();
    }
  });
  pageRefs(doc).forEach((r) => {
    const key = sameSiteKey(r.url, o.origin);
    if (key === null) return;
    const file = o.resolve(key);
    if (file) r.set(relPath(from, file) + new URL(r.url, o.origin).hash);
    else missing.push(key);
  });
  return { missing };
}

export const serialize = (doc: Document) => `<!DOCTYPE html>\n${doc.documentElement.outerHTML}\n`;

// ── The README ───────────────────────────────────────────────────────────────────────────────────

export function readmeText(o: { siteName: string; date: string; pages: string[]; leftOut: string[]; skipped: string[]; notes: Record<string, string[]>; missing: string[] }): string {
  const noted = Object.entries(o.notes).filter(([, n]) => n.length);
  return [
    `${o.siteName}: a copy of your website`,
    `Made ${o.date} from your publiSH site.`,
    '',
    'WHAT THIS IS',
    'Your pages as plain files. Open index.html to look at it, or upload the whole folder to any web host.',
    'It is yours: nothing in it phones home, and it keeps working without publiSH.',
    '',
    'WHAT IS IN IT',
    ...o.pages.map((p) => `  ${p === '/' ? 'Home' : p}  ->  ${pageFile(p)}`),
    '  assets/  your styles, fonts and photos',
    '',
    'WHAT IS NOT IN IT',
    ...(o.leftOut.length
      ? [`  ${o.leftOut.join(', ')}: these policy pages describe how publiSH's shop, accounts and email work, which will not be true`, '  on your own host. Write your own for wherever the site goes.']
      : []),
    ...(o.skipped.length ? [`  ${o.skipped.join(', ')}: skipped. A page that is not public yet (it sends visitors elsewhere) is not copied; if it should be`, '  there, publish it and make the copy again.'] : []),
    '  Anything that needs a server did not come with it: the shop (cart and checkout), accounts, the contact form,',
    '  the email list, bookings and the page editor. Where one was, the page shows a short note instead.',
    ...(noted.length ? ['', 'PAGES WITH A NOTE WHERE A FEATURE WAS', ...noted.map(([p, n]) => `  ${p}: ${[...new Set(n)].join(' / ')}`)] : []),
    ...(o.missing.length ? ['', 'FILES THAT COULD NOT BE COPIED (the page still refers to them)', ...o.missing.map((m) => `  ${m}`)] : []),
    '',
    'USING YOUR OWN DOMAIN',
    'Upload the folder to a static host (any will do), then point your domain at that host. Your domain is yours to move.',
    '',
  ].join('\n');
}
