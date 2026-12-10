// Notes on previews (lib/preview-notes.ts), in the browser: which part of the page a click picked, how to say it
// in words for the owner ("Photo in “Fresh every morning”"), and a short CSS path to find it again for the
// client's "Show me". Reads the page only; never marks it (the page markup is every site's, 4U3D's included).
import { ANCHOR_MAX, PLACE_MAX } from './preview-notes';

/** The parts a note is about: a click on a word inside one picks the whole part. */
const PART = 'img,picture,video,iframe,svg,h1,h2,h3,h4,h5,h6,p,blockquote,a,button,li,figure,dt,dd,td,th,label,input,textarea,select';

/** The page's own region a part is in: its <main>, else the site header or footer. Null: none (a dialog, a corner tag). */
export function noteRoot(el: Element): Element | null {
  return el.closest('main') ?? el.closest('header') ?? el.closest('footer');
}

/** A region by name, the way noteRoot found it: the page's <main>, the first header, the footer outside <main>. */
const regionOf = (doc: Document, base: string) =>
  base === 'main' ? doc.querySelector('main') : base === 'header' ? doc.querySelector('header:not(main header)') : base === 'footer' ? doc.querySelector('footer:not(main footer)') : null;

/** The part a click on `target` means, or null when it is outside the page's own regions. */
export function pickPart(target: Element): Element | null {
  const root = noteRoot(target);
  if (!root) return null;
  const part = target.closest(PART);
  const picked = part && root.contains(part) ? part : target;
  // A link or button around a photo is about the photo; a picture element is about its image.
  const img = picked.matches('a,button,picture,figure') ? picked.querySelector('img,video') : null;
  return img && picked.textContent?.trim() === '' ? img : picked;
}

const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function kind(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'img' || tag === 'picture' || tag === 'figure') return 'Photo';
  if (tag === 'video' || tag === 'iframe') return 'Video';
  if (tag === 'svg') return 'Icon';
  if (/^h[1-6]$/.test(tag)) return 'Heading';
  if (tag === 'a') return el.classList.contains('btn') || el.classList.contains('btn-outline') ? 'Button' : 'Link';
  if (tag === 'button') return 'Button';
  if (tag === 'li' || tag === 'dt' || tag === 'dd') return 'List item';
  if (tag === 'blockquote') return 'Quote';
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'label') return 'Form field';
  if (tag === 'p' || tag === 'td' || tag === 'th') return 'Text';
  return 'Part';
}

/**
 * What a part says, as a screen reader would hear it: its own aria-label if it has one, otherwise its text
 * without anything marked aria-hidden (a scene hotspot's number badge, an icon's glyph), so a numbered
 * hotspot reads "About the boosters", not "1About the boosters".
 */
function spokenText(el: Element): string {
  const label = squash(el.getAttribute('aria-label'));
  if (label) return label;
  if (!el.querySelector('[aria-hidden="true"]')) return squash(el.textContent);
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  return squash(copy.textContent);
}

/** "Heading “Fresh every morning”", "Photo in “Our candles”", "Link “Menu” in the header". */
export function describePart(el: Element): string {
  const k = kind(el);
  const own = k === 'Photo' || k === 'Video' ? squash(el.getAttribute('alt') ?? el.querySelector('img')?.getAttribute('alt')) : spokenText(el);
  const root = noteRoot(el);
  const rootTag = root?.tagName.toLowerCase();
  const section = rootTag === 'main' ? el.closest('section') : null;
  const heading = section ? squash(section.querySelector('h1,h2,h3')?.textContent) : '';
  let out = own ? `${k} “${cut(own, 60)}”` : k;
  if (rootTag === 'header') out += ' in the header';
  else if (rootTag === 'footer') out += ' in the footer';
  else if (heading && heading !== own) out += ` in “${cut(heading, 60)}”`;
  return cut(out, PLACE_MAX);
}

/** A CSS path from the region to `el` (tag:nth-of-type steps), shortened from the deep end to fit. */
export function anchorOf(el: Element): string {
  const root = noteRoot(el);
  if (!root) return '';
  const steps: string[] = [];
  for (let at: Element | null = el; at && at !== root; at = at.parentElement) {
    const tag = at.tagName.toLowerCase();
    if (!/^[a-z][a-z0-9]{0,15}$/.test(tag)) return '';
    const same = at.parentElement ? Array.from(at.parentElement.children).filter((c) => c.tagName === at!.tagName) : [];
    const n = same.indexOf(at) + 1;
    if (n > 999) return '';
    steps.unshift(same.length > 1 ? `${tag}:nth-of-type(${n})` : tag);
  }
  const base = root.tagName.toLowerCase();
  while (steps.length && `${base}>${steps.join('>')}`.length > ANCHOR_MAX) steps.pop();
  return steps.length ? `${base}>${steps.join('>')}` : base;
}

/** The element an anchor points to on this page, or null. */
export function findAnchor(doc: Document, anchor: string): Element | null {
  if (!anchor) return null;
  try {
    const [base, ...rest] = anchor.split('>');
    const root = regionOf(doc, base);
    if (!root) return null;
    return rest.length ? root.querySelector(`:scope>${rest.join('>')}`) : root;
  } catch {
    return null;
  }
}
