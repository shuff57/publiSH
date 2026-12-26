// HTML snippets: bits of markup the platform owner writes for one site (a drawn app mockup, a figure the sections
// can't make), placed on a page by the HTML block section (components/site-sections/defs.ts htmlBlock). Only the
// platform owner writes them (app/api/admin/html-snippets); a site admin can place, move and hide the block.
//
// Two layers, each safe alone:
//   1. On save (checkSnippetHtml): anything outside the allowlist is REFUSED with a message that names it, so what
//      is stored is what the owner meant, and nothing is quietly unwrapped.
//   2. Every time a page is drawn (sanitizeSnippet, called by snippetsForPage on the server): the stored markup is
//      cleaned again with the same allowlist. Tags that can change how a browser parses what is inside them (svg,
//      math, template, noscript, style, textarea, select, table…) are dropped WITH everything inside them, never
//      unwrapped. The page gets only the cleaned string; this file never reaches the browser.
//
// The allowlist: plain text tags, links and pictures. Attributes: class (tokens of A-Z a-z 0-9 _ -, at most 12),
// title, aria-label, aria-hidden (true|false), tabindex (-1|0); href and rel on a (a page on this site, a #section, https
// or mailto, the same rules as every other link: lib/builder/rich-text.ts safeHref); src, alt, width, height and
// loading on img (src only a file on this site under /api/images/, /templates/ or /brand/, resolved like a browser
// would). Never style, id, name, srcset, target, on*, data-*. Links get rel="noopener noreferrer".
import sanitizeHtml from 'sanitize-html';
import { safeHref } from './builder/rich-text';
import { allowedUrl } from './custom-css';
import { snippetIdOk } from './snippet-id';

export const MAX_SNIPPET_HTML = 20_000;
export const MAX_SNIPPET_NAME = 80;
export const MAX_SNIPPETS = 40;

export const SNIPPET_TAGS: readonly string[] = [
  'div', 'span', 'p', 'br', 'hr', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup', 'mark', 'code', 'kbd', 'pre', 'blockquote',
  'figure', 'figcaption', 'section', 'article', 'aside', 'header', 'footer', 'a', 'img',
];
const TAGS = new Set(SNIPPET_TAGS);

/**
 * Dropped with everything inside them at render, not just the tag: where a browser parses the inside differently
 * from the sanitizer's parser (raw text, foreign content, templates, tables' foster parenting), or where the inside
 * is never meant to show. The save check refuses them (and every other tag outside the allowlist) outright.
 */
export const DROP_WHOLE: readonly string[] = [
  'script', 'style', 'textarea', 'title', 'xmp', 'plaintext', 'listing', 'noscript', 'noembed', 'noframes',
  'template', 'svg', 'math', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal', 'fencedframe',
  'form', 'input', 'button', 'select', 'option', 'optgroup', 'datalist', 'output', 'meter', 'progress',
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'video', 'audio', 'source', 'track', 'picture', 'canvas', 'map', 'area',
  'head', 'base', 'meta', 'link', 'html', 'body', 'dialog', 'details', 'summary', 'slot', 'search', 'selectedcontent',
];

const GLOBAL_ATTRS = ['class', 'title', 'aria-label', 'aria-hidden', 'tabindex'];
const TAG_ATTRS = new Map<string, readonly string[]>([
  ['a', ['href', 'rel']],
  ['img', ['src', 'alt', 'width', 'height', 'loading']],
]);
const CLASS_TOKEN = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_CLASSES = 12;
const MAX_TEXT_ATTR = 200;

/** A link: what every other link on the site may be (safeHref), but no phone numbers: https, mailto or this site. */
function hrefOk(v: string): boolean {
  const h = safeHref(v);
  return h !== null && h === v && !/^tel:/i.test(h);
}

/** Where a snippet's pictures may come from: ASSET_PATHS (lib/custom-css.ts) but its fonts. */
const IMG_PATHS = ['/api/images/', '/templates/', '/brand/'];

/** A picture: a file on this site under IMG_PATHS (resolved like a browser would, by allowedUrl), never data: or another site. */
function srcOk(v: string): boolean {
  return allowedUrl(v) && IMG_PATHS.some((p) => new URL(v, 'https://x.invalid/a/b').pathname.startsWith(p));
}

/** Why one attribute can't stay on a tag, or null when it can. */
export function attrProblem(tag: string, name: string, value: string): string | null {
  const allowed = GLOBAL_ATTRS.includes(name) || (TAG_ATTRS.get(tag)?.includes(name) ?? false);
  if (!allowed) return `<${tag}> can’t have ${name}=.`;
  switch (name) {
    case 'class': {
      const tokens = value.split(/[ \t\n\f\r]+/).filter(Boolean);
      if (tokens.length > MAX_CLASSES) return `A class list can have at most ${MAX_CLASSES} names.`;
      const bad = tokens.find((t) => !CLASS_TOKEN.test(t));
      return bad === undefined ? null : `Class names use letters, digits, - and _ only (not “${bad.slice(0, 40)}”).`;
    }
    case 'aria-hidden':
      return value === 'true' || value === 'false' ? null : 'aria-hidden is true or false.';
    case 'tabindex':
      return value === '-1' || value === '0' ? null : 'tabindex is -1 or 0.';
    case 'loading':
      return value === 'lazy' || value === 'eager' ? null : 'loading is lazy or eager.';
    case 'width':
    case 'height':
      return /^\d{1,4}$/.test(value) ? null : `${name} is a number of pixels.`;
    case 'rel':
      // Saved markup comes back with rel="noopener noreferrer" on links; it saves again as it is.
      return value.split(/[ \t\n\f\r]+/).filter(Boolean).every((t) => t === 'noopener' || t === 'noreferrer' || t === 'nofollow') ? null : 'rel is noopener, noreferrer or nofollow.';
    case 'href':
      return hrefOk(value) ? null : `A link must go to a page on this site, a #section, https:// or mailto: (not “${value.slice(0, 60)}”).`;
    case 'src':
      return srcOk(value) ? null : `A picture must be a file on this site, under /api/images/, /templates/ or /brand/ (not “${value.slice(0, 60)}”).`;
    default:
      return value.length <= MAX_TEXT_ATTR ? null : `${name} is at most ${MAX_TEXT_ATTR} characters.`;
  }
}

/** The attributes that may stay, checked one by one; a link gets rel="noopener noreferrer". */
function keepAttribs(tag: string, attribs: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(attribs)) {
    // `name` is one of the allowlist's own names here (never __proto__), so a plain object is fine.
    if (attrProblem(tag, name, value) === null) out[name] = value;
  }
  // Every link gets exactly this rel, whatever was written; a link without an address gets none.
  delete out.rel;
  if (tag === 'a' && out.href) out.rel = 'noopener noreferrer';
  return out;
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...SNIPPET_TAGS],
  allowedAttributes: { '*': GLOBAL_ATTRS, a: ['href', 'rel'], img: ['src', 'alt', 'width', 'height', 'loading'] },
  allowedSchemes: ['https', 'mailto'],
  allowedSchemesByTag: {},
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  // 'discard', not 'completelyDiscard': the latter also drops text at the top level (outside any tag). Every tag whose
  // inside could be parsed differently is in nonTextTags, which drops its whole inside in either mode; any other
  // tag outside the allowlist loses only itself, and what was inside it is cleaned like the rest.
  disallowedTagsMode: 'discard',
  nonTextTags: [...DROP_WHOLE],
  nestingLimit: 40,
  enforceHtmlBoundary: false,
  parseStyleAttributes: false,
  transformTags: { '*': (tagName, attribs) => ({ tagName, attribs: keepAttribs(tagName, attribs) }) },
};

/** Cleans stored markup for a page (layer 2). Anything that isn't text of the right size shows nothing. */
export function sanitizeSnippet(html: unknown): string {
  if (typeof html !== 'string' || html.length > MAX_SNIPPET_HTML) return '';
  return sanitizeHtml(html, OPTIONS);
}

/**
 * Cleaned markup kept in this Worker's memory, so a page view doesn't clean the same snippet again (a 20 KB snippet
 * takes a few ms). Keyed by the stored markup itself, never by id and time: updated_at counts whole seconds, so two
 * saves in one second would keep a stale entry. At most CACHE_MAX entries (each at most 20 KB), the least recently used dropped.
 */
const CACHE_MAX = 64;
const cleaned = new Map<string, string>();
let cleanings = 0;

/** sanitizeSnippet, remembered (layer 2 still runs on every markup the Worker hasn't cleaned before). */
export function sanitizeSnippetCached(html: unknown): string {
  if (typeof html !== 'string' || html.length > MAX_SNIPPET_HTML) return '';
  const hit = cleaned.get(html);
  if (hit !== undefined) {
    // Most recently used last, so the oldest unused one goes first.
    cleaned.delete(html);
    cleaned.set(html, hit);
    return hit;
  }
  const out = sanitizeSnippet(html);
  cleanings++;
  if (cleaned.size >= CACHE_MAX) cleaned.delete(cleaned.keys().next().value!);
  cleaned.set(html, out);
  return out;
}

/** For tests: what is remembered, and forgetting it. */
export const snippetCache = {
  size: () => cleaned.size,
  has: (html: string) => cleaned.has(html),
  /** How many times markup was cleaned because it wasn't remembered. */
  cleanings: () => cleanings,
  clear: () => cleaned.clear(),
  max: CACHE_MAX,
};

export type SnippetCheck = { ok: true; value: string } | { ok: false; error: string };

/** Checks markup on save (layer 1): refuses any tag or attribute outside the allowlist, naming the first one. */
export function checkSnippetHtml(input: unknown): SnippetCheck {
  if (typeof input !== 'string') return { ok: false, error: 'The HTML must be text.' };
  if (input.length > MAX_SNIPPET_HTML) return { ok: false, error: `The HTML is at most ${MAX_SNIPPET_HTML.toLocaleString('en-US')} characters.` };
  const problems: string[] = [];
  sanitizeHtml(input, {
    ...OPTIONS,
    onOpenTag: (tag, attribs) => {
      if (!TAGS.has(tag)) {
        problems.push(`<${tag}> isn’t allowed.`);
        return;
      }
      for (const [name, value] of Object.entries(attribs)) {
        const p = attrProblem(tag, name, value);
        if (p) problems.push(p);
      }
    },
  });
  // A comment, doctype or processing instruction the parser passes over still has no place here.
  if (/<!|<\?/.test(input)) problems.push('Comments and <! … > declarations aren’t allowed.');
  if (problems.length) return { ok: false, error: problems.length > 1 ? `${problems[0]} (And ${problems.length - 1} more.)` : problems[0] };
  return { ok: true, value: sanitizeSnippet(input) };
}

export interface Snippet {
  id: string;
  name: string;
  html: string;
  updatedAt: string;
}

export type SnippetInput = { ok: true; value: { id: string; name: string; html: string } } | { ok: false; error: string };

/** A snippet sent by the owner's editor: { id, name, html }. */
export function checkSnippet(body: unknown): SnippetInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Send { id, name, html }.' };
  const b = body as Record<string, unknown>;
  const id = Object.prototype.hasOwnProperty.call(b, 'id') ? b.id : undefined;
  if (!snippetIdOk(id)) return { ok: false, error: 'The short name is lower-case letters, digits and hyphens, starting with a letter (at most 40).' };
  const rawName = Object.prototype.hasOwnProperty.call(b, 'name') ? b.name : '';
  if (typeof rawName !== 'string' || rawName.length > MAX_SNIPPET_NAME) return { ok: false, error: `The name is text of at most ${MAX_SNIPPET_NAME} characters.` };
  const html = checkSnippetHtml(Object.prototype.hasOwnProperty.call(b, 'html') ? b.html : undefined);
  if (!html.ok) return html;
  return { ok: true, value: { id, name: rawName.trim(), html: html.value } };
}

// ── Storage (D1 table html_snippets, migration 0090) ───────────────────────────────────────────────────────

export async function listSnippets(db: D1Database): Promise<Snippet[]> {
  const { results } = await db.prepare('SELECT id, name, html, updated_at FROM html_snippets ORDER BY id').all<{ id: string; name: string; html: string; updated_at: string }>();
  return results.map((r) => ({ id: r.id, name: r.name, html: r.html, updatedAt: r.updated_at }));
}

/** Saves one snippet (already checked by checkSnippet). False when the site already has MAX_SNIPPETS others. */
export async function saveSnippet(db: D1Database, s: { id: string; name: string; html: string }): Promise<boolean> {
  const others = await db.prepare('SELECT COUNT(*) AS n FROM html_snippets WHERE id != ?').bind(s.id).first<{ n: number }>();
  if ((others?.n ?? 0) >= MAX_SNIPPETS) return false;
  await db
    .prepare('INSERT INTO html_snippets (id, name, html, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET name = excluded.name, html = excluded.html, updated_at = CURRENT_TIMESTAMP')
    .bind(s.id, s.name, s.html)
    .run();
  return true;
}

export async function deleteSnippet(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM html_snippets WHERE id = ?').bind(id).run();
}

/**
 * The site's snippets for a page (those named in `names`, or all), cleaned again (layer 2), by short name. A plain object (it crosses to the editor
 * as a prop; React refuses null-prototype objects there), so it is read with own-key checks only
 * (render.tsx HtmlBlock). No table yet (a database before migration 0090) or a failed read: no snippets, and the
 * blocks show nothing.
 */
export async function snippetsForPage(db: D1Database, names?: readonly string[]): Promise<Record<string, string>> {
  // A page reads only the snippets its blocks name (each is cleaned on every view); the editor, with no names, reads all.
  const wanted = names?.filter((n) => snippetIdOk(n)).slice(0, MAX_SNIPPETS);
  if (wanted && wanted.length === 0) return {};
  let rows: { id: string; html: string }[];
  try {
    const stmt = wanted
      ? db.prepare(`SELECT id, html FROM html_snippets WHERE id IN (${wanted.map(() => '?').join(', ')}) ORDER BY id`).bind(...wanted)
      : db.prepare('SELECT id, html FROM html_snippets ORDER BY id LIMIT ?').bind(MAX_SNIPPETS);
    rows = (await stmt.all<{ id: string; html: string }>()).results;
  } catch {
    return {};
  }
  return Object.fromEntries(rows.filter((r) => snippetIdOk(r.id)).map((r) => [r.id, sanitizeSnippetCached(r.html)]));
}
