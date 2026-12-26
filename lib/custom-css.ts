// A site's own CSS (Admin → Pages → Site style → Custom CSS): the escape hatch for one-offs the style options
// don't cover, written by the site's admin (decided 2026-12-11). It reaches the site's public pages and the
// page editor's preview, never the admin, sign-in, account or payment pages (customCssAllowedOn).
//
// It is checked when saved and again when shown, because the admin who writes it is not the platform owner:
//   - at most MAX_CUSTOM_CSS characters;
//   - no backslash at all: CSS escapes (\75rl(, \), \9 ) could spell or smuggle what the checks look for, so the
//     owner writes the character itself (content: "·", not "\00b7");
//   - nothing that loads from another site: no @import, and url() only for a data: picture (PNG, SVG, WebP), or a file on
//     this site under ASSET_PATHS, resolved the way a browser does (".." and "%2e%2e" followed), with no query,
//     no fragment, and no space or control character in it; an unquoted one holds no quote and no "/*";
//   - nothing that runs code or fetches by another name: expression(), behavior, -moz-binding, javascript:,
//     vbscript:, image-set(), image(), src(), attr(), @namespace;
//   - the checks run with comments kept (a "comment" inside a string is not one) and removed (a word split by
//     one is checked whole);
//   - when shown, every "<" is written as the CSS escape \3c , so the text can never close its <style> tag.
// The CSS can still restyle or hide parts of the site's own public pages: that is what it is for.
//
// Stable hooks to aim at (CSS-module class names change with every build; these don't):
//   [data-section="<type>"]   every section, by its kind (hero, features, text, …)
//   [data-sid="<id>"]         one section, by its id
//   [data-part="<field>"]     a section's text fields: title, text, eyebrow, items.title, … (item numbers dropped)
//   [data-part="header"], header-bar, header-brand, header-nav, header-link, header-actions
//   [data-part="footer"], footer-inner, footer-brand, footer-tagline, footer-col ([data-col]), footer-link,
//     footer-bottom, footer-copyright, footer-credit
//   .btn, .btn-outline, .site-container, and the style's CSS variables (--bg, --text, --accent, --font-display, …)

export const MAX_CUSTOM_CSS = 64 * 1024;

/** Files on this site a url() may point at: uploaded photos and fonts, the template pictures, the brand files. */
export const ASSET_PATHS = ['/api/images/', '/api/fonts/', '/templates/', '/brand/'];

/** Written-in pictures only, PNG, SVG or WebP (decided 2026-12-11). Fonts come from this site (/api/fonts/…), never data:. */
const DATA_URL = /^data:image\/(svg\+xml|png|webp)[;,]/i;

/** Comments taken out entirely: stricter than CSS (which reads one as a space), so a word split by one is checked whole. */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?(\*\/|$)/g, '');

/** Ways to load or run something that never belong in a site's own CSS (checked on decoded, lower-case text). */
const FORBIDDEN: { re: RegExp; why: string }[] = [
  { re: /@import\b/, why: '@import (it loads CSS from elsewhere)' },
  { re: /@namespace\b/, why: '@namespace' },
  { re: /expression\s*\(/, why: 'expression()' },
  // IE's behavior, under any name that ends in it (*behavior, _behavior, -ms-behavior), but for the two real properties
  // that do: scroll-behavior and overscroll-behavior (their -x / -y / -block / -inline forms don't end in it).
  { re: /(^|[^a-z0-9_-])(?!(?:over)?scroll-behavior\s*:)[a-z0-9_-]*behavior\s*:/, why: 'behavior' },
  { re: /-moz-binding/, why: '-moz-binding' },
  { re: /javascript\s*:/, why: 'javascript:' },
  { re: /vbscript\s*:/, why: 'vbscript:' },
  { re: /image-set\s*\(/, why: 'image-set() (use url() instead)' },
  { re: /(^|[^a-z0-9_-])image\s*\(/, why: 'image() (use url() instead)' },
  { re: /(^|[^a-z0-9_-])src\s*\(/, why: 'src() (use url() instead)' },
  // attr() can be typed as an address (attr(data-x type(<url>))); browsers ignore it today, but not for sure later.
  { re: /(^|[^a-z0-9_-])attr\s*\(/, why: 'attr()' },
];

/**
 * Whether a string in the CSS is cut short or never closed: a line break (or form feed) ends a CSS string early, and
 * what follows is then read as CSS, not as the text this check saw (#74 review). Read the way the browser reads it:
 * comments outside strings are skipped, a quote inside a comment opens nothing. (No escapes: backslashes are refused.)
 */
export function brokenString(css: string): boolean {
  let quote = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\n' || c === '\r' || c === '\f') return true;
    } else if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) return false;
      i = end + 1;
    } else if (c === '"' || c === "'") quote = c;
  }
  return quote !== '';
}

/** Every url(...) in the text, unquoted or quoted, as its address. */
function urls(css: string): string[] {
  const out: string[] = [];
  // CSS function names ignore case: URL( and Url( fetch like url(.
  // Only CSS's own spaces are trimmed (JavaScript's \s and trim() also take a no-break space, which CSS keeps).
  const re = /url[ \t\n\r\f]*\([ \t\n\r\f]*(?:"([^"]*)"|'([^']*)'|([^)]*?))[ \t\n\r\f]*\)/gi;
  for (const m of css.matchAll(re)) {
    // A quote inside an unquoted address: the browser drops it as a bad url, and the quote could then read with a
    // later one differently from this check. Never allowed.
    // "/*" inside an unquoted address: the browser reads it as part of the address, but brokenString and the
    // comment-free pass read a comment there, so the two could disagree on what follows (#74 review, INFO). Never allowed.
    out.push(
      m[3] !== undefined && /["']/.test(m[3])
        ? '(a quote inside an unquoted url)'
        : m[3] !== undefined && m[3].includes('/*')
          ? '(a comment opener inside an unquoted url)'
          : (m[1] ?? m[2] ?? m[3] ?? ''),
    );
  }
  // A url( that never closes still starts a fetch in some browsers: treat what follows as its address. Every url( is
  // counted, even one written inside a string (an SVG's url(#id) in a data: picture is refused: write url%28…%29).
  const opened = (css.match(/url[ \t\n\r\f]*\(/gi) ?? []).length;
  if (opened !== out.length) out.push('(unclosed url)');
  return out;
}

/** Whether a url() address is allowed: a data: picture (PNG, SVG, WebP), or a file under ASSET_PATHS on this site. */
export function allowedUrl(raw: string): boolean {
  // No line break, tab or other control character anywhere, before the data: allowance too: a line break ends a CSS
  // string early, so a "data:" address could read differently in the browser (#74 review). Plain spaces stay
  // allowed in a written-in picture (an SVG's attributes).
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(raw)) return false;
  const u = raw.replace(/^[ \t\n\r\f]+|[ \t\n\r\f]+$/g, '');
  if (DATA_URL.test(u)) return true;
  // A browser drops tabs and newlines from an address (".<TAB>." is ".."), and spaces have no place in one:
  // any space or control character, of any kind, refuses it.
  if (/[\s\u0000-\u001f\u007f-\u009f\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f\u3000\ufeff]/.test(u)) return false;
  if (u.includes('\\') || /[?#]/.test(u) || /%(2e|2f|5c)/i.test(u) || !u.startsWith('/') || u.startsWith('//')) return false;
  // Where the browser would really go: ".." and "." followed. It must stay on this site, under an asset path.
  let at: URL;
  try {
    at = new URL(u, 'https://x.invalid/a/b');
  } catch {
    return false;
  }
  if (at.origin !== 'https://x.invalid' || at.search || at.hash) return false;
  return ASSET_PATHS.some((p) => at.pathname.startsWith(p));
}

/**
 * Pages the custom CSS never reaches: the admin, and everywhere someone signs in, types a password or pays, so a
 * site's own CSS can't restyle, hide or mimic them. The editor's preview of one of these pages (/builder/<key>)
 * skips it too.
 */
export const CUSTOM_CSS_SKIP = ['/admin', '/login', '/signup', '/forgot-password', '/reset-password', '/account', '/orders', '/checkout', '/api'];

export function customCssAllowedOn(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  const preview = /^\/builder\/([^/]+)/.exec(path);
  const page = preview ? `/${preview[1]}` : path;
  return !CUSTOM_CSS_SKIP.some((p) => page === p || page.startsWith(`${p}/`));
}

export type CssCheck = { ok: true; value: string } | { ok: false; error: string };

/** Checks a site's custom CSS. The value is the text as given (trimmed), to be shown with customCssForStyle. */
export function checkCustomCss(input: unknown): CssCheck {
  if (input === null || input === undefined || input === '') return { ok: true, value: '' };
  if (typeof input !== 'string') return { ok: false, error: 'Custom CSS must be text.' };
  const css = input.replace(/\r\n?/g, '\n').trim();
  if (css.length > MAX_CUSTOM_CSS) return { ok: false, error: `Custom CSS can be at most ${MAX_CUSTOM_CSS / 1024} KB (this is ${Math.ceil(css.length / 1024)} KB).` };
  if (css.includes('\u0000')) return { ok: false, error: 'Custom CSS has a character it can’t use.' };
  // No escapes at all: the checks below then read exactly what the browser reads.
  if (css.includes('\\')) return { ok: false, error: 'Custom CSS can’t use a backslash (\\). Write the character itself, for example content: "·" rather than "\\00b7".' };
  if (brokenString(css)) return { ok: false, error: 'Custom CSS has a quoted string that a line break cuts short, or that never closes.' };
  // Checked with comments left in (a "comment" inside a string is not one) and taken out (a comment can split a
  // word), so neither can hide a forbidden piece.
  for (const text of [css, stripComments(css)]) {
    const lower = text.toLowerCase();
    for (const f of FORBIDDEN) if (f.re.test(lower)) return { ok: false, error: `Custom CSS can’t use ${f.why}.` };
    for (const u of urls(text)) {
      if (!allowedUrl(u)) return { ok: false, error: `Custom CSS can only use pictures and fonts from this site or written in (data:), not "${u.slice(0, 80)}".` };
    }
  }
  return { ok: true, value: css };
}

/**
 * The CSS as it goes inside <style>: checked again (an old row, or one written straight to the database, is
 * dropped whole if it fails), then every "<" written as \3c , which means the same in CSS but can never end
 * the <style> element.
 */
export function customCssForStyle(stored: unknown): string {
  const v = checkCustomCss(stored);
  if (!v.ok || !v.value) return '';
  return v.value.replace(/</g, '\\3c ');
}
