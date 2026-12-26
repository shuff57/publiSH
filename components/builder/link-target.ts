// What a button's "Goes to" value means, in the owner's words. The stored value never changes shape:
// a path ("/custom"), a path and link name ("/custom#form"), a link name on this page ("#form"),
// "tel:…", "mailto:…" or an address ("https://…"). The picker (LinkField.tsx) only reads and writes those strings.

import { parseInline } from '@/lib/builder/rich-text';
import { sectionHeadingIds, sectionName } from '@/lib/builder/ops';
import type { Section, SectionDefs } from '@/lib/builder/types';

export type LinkKind = 'page' | 'section' | 'phone' | 'email' | 'web';

export const LINK_KINDS: { kind: LinkKind; label: string }[] = [
  { kind: 'page', label: 'A page on this site' },
  { kind: 'section', label: 'A section on this page' },
  { kind: 'phone', label: 'A phone number' },
  { kind: 'email', label: 'An email address' },
  { kind: 'web', label: 'A web address' },
];

/** A page of this site, by name. */
export interface PageChoice {
  href: string;
  label: string;
}

/** A section of the page being edited. `anchor` is its link name ('' when it has none yet). */
export interface SectionChoice {
  anchor: string;
  label: string;
  /** A saved link can still point to the heading after the owner gives this section another link name. */
  heading?: string;
}

export function pageSectionChoices(sections: readonly Section[], defs: SectionDefs): SectionChoice[] {
  const ids = sectionHeadingIds(sections, defs);
  return sections.map(s => {
    const heading = ids.get(s.id);
    return { anchor: s.anchor || heading || '', heading, label: sectionName(s, defs) };
  });
}

/** The value split into what each control holds. Only the parts of the chosen kind are filled. */
export interface LinkParts {
  kind: LinkKind;
  /** page: the chosen page's address. */
  path: string;
  /** page: a link name on that page (optional). section: the chosen section's link name. */
  anchor: string;
  /** phone, email, web: what is typed. */
  text: string;
}

const BLANK: LinkParts = { kind: 'page', path: '', anchor: '', text: '' };

/**
 * Reads a stored value. Anything the lists do not recognise is a "web" value holding the raw text, so an old
 * link is never lost or rewritten: build(parse(v)) === v for every v.
 */
export function parseTarget(href: string, pages: readonly PageChoice[], sections: readonly SectionChoice[]): LinkParts {
  if (!href) return BLANK;
  if (href.startsWith('#') && href.length > 1 && sections.some((s) => s.anchor === href.slice(1) || s.heading === href.slice(1))) {
    return { kind: 'section', path: '', anchor: href.slice(1), text: '' };
  }
  // Exactly "tel:" / "mailto:" in lower case with something after it, so the text puts the same value back.
  if (href.startsWith('tel:') && href.length > 4) return { kind: 'phone', path: '', anchor: '', text: href.slice(4) };
  if (href.startsWith('mailto:') && href.length > 7) return { kind: 'email', path: '', anchor: '', text: href.slice(7) };
  if (pages.some((p) => p.href === href)) return { kind: 'page', path: href, anchor: '', text: '' };
  const hash = href.indexOf('#');
  if (hash > 0 && hash < href.length - 1) {
    const path = href.slice(0, hash);
    // A page that is listed, then the link name of a section on it ("/custom#form").
    if (pages.some((p) => p.href === path)) return { kind: 'page', path, anchor: href.slice(hash + 1), text: '' };
  }
  return { kind: 'web', path: '', anchor: '', text: href };
}

/** The stored value for what the controls hold; '' while nothing is chosen. */
export function buildTarget(p: LinkParts): string {
  switch (p.kind) {
    case 'page':
      return p.path ? p.path + (p.anchor ? `#${p.anchor}` : '') : '';
    case 'section':
      return p.anchor ? `#${p.anchor}` : '';
    case 'phone':
      return p.text ? `tel:${p.text}` : '';
    case 'email':
      return p.text ? `mailto:${p.text}` : '';
    case 'web':
      return p.text;
  }
}

/** Sections shown by their name; two with the same name get a number so they can be told apart. */
export function sectionOptions(sections: readonly SectionChoice[], selected?: string): SectionChoice[] {
  const seen = new Map<string, number>();
  const total = new Map<string, number>();
  for (const s of sections) total.set(s.label, (total.get(s.label) ?? 0) + 1);
  return sections.map((s) => {
    const n = (seen.get(s.label) ?? 0) + 1;
    seen.set(s.label, n);
    const anchor = selected && selected === s.heading ? selected : s.anchor;
    return { anchor, label: (total.get(s.label) ?? 0) > 1 ? `${s.label} (${n})` : s.label };
  });
}

/** One line under the picker: where the button goes, in words. */
export function describeTarget(href: string, pages: readonly PageChoice[], sections: readonly SectionChoice[]): string {
  const p = parseTarget(href, pages, sections);
  if (!href) return 'Not set yet. Choose where the button goes.';
  switch (p.kind) {
    case 'page': {
      const name = pages.find((x) => x.href === p.path)?.label ?? p.path;
      return p.anchor ? `Goes to the ${name} page, then to its “${p.anchor}” section.` : `Goes to the ${name} page.`;
    }
    case 'section': {
      const name = sectionOptions(sections, p.anchor).find((s) => s.anchor === p.anchor)?.label ?? p.anchor;
      return `Goes to the “${name}” section on this page.`;
    }
    case 'phone':
      return p.text ? `Calls ${p.text}.` : 'Not set yet. Type the number.';
    case 'email':
      return p.text ? `Writes an email to ${p.text}.` : 'Not set yet. Type the address.';
    case 'web':
      return /^https:\/\//i.test(p.text) ? `Opens ${p.text}.` : `Goes to ${p.text}.`;
  }
}

// ── The rich-text Link button (Fields.tsx RichTools): [words](href) in the text, chosen with the picker ──────

/** A [words](href) link in rich text, by where it sits. The pattern is the renderer's (lib/builder/rich-text.ts). */
export interface RichLinkSpot {
  start: number;
  end: number;
  words: string;
  href: string;
}

const RICH_LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** The link the selection is inside (or covers exactly); a bare cursor just before or just after one is not in it. */
export function richLinkAt(text: string, a: number, b: number): RichLinkSpot | null {
  for (const m of text.matchAll(RICH_LINK)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (a < start || b > end) continue;
    if (a === b && (a === start || a === end)) continue;
    return { start, end, words: m[1], href: m[2] };
  }
  return null;
}

/** Whether [words](href) is shown on the page as a link (not as the typed brackets). */
export function richLinkWorks(href: string): boolean {
  const nodes = parseInline(`[x](${href.trim()})`);
  return nodes.length === 1 && nodes[0].t === 'a';
}

/** Why a link cannot go in the words as it is, in words, or null. */
export function richLinkProblem(href: string): string | null {
  const h = href.trim();
  if (!h || richLinkWorks(h)) return null;
  if (/[\s()]/.test(h)) return 'A link in the words cannot hold spaces or brackets. Write it without them, like 5550100.';
  return 'That is not a link the page can use yet. Choose a page, or finish the address.';
}

/**
 * The text after the Link button's Apply, and the words to select after it. What it writes is exactly what the
 * old prompt wrote: the selected words (or "link words") as [words](href). Inside a link that is there already,
 * only its href changes, and an empty href takes the link off and keeps its words. Null: nothing to change.
 */
export function applyRichLink(text: string, a: number, b: number, href: string): { text: string; select: [number, number] } | null {
  const h = href.trim();
  const spot = richLinkAt(text, a, b);
  if (spot) {
    const put = h ? `[${spot.words}](${h})` : spot.words;
    const at = spot.start + (h ? 1 : 0);
    return { text: text.slice(0, spot.start) + put + text.slice(spot.end), select: [at, at + spot.words.length] };
  }
  if (!h) return null;
  const picked = text.slice(a, b) || 'link words';
  return { text: `${text.slice(0, a)}[${picked}](${h})${text.slice(b)}`, select: [a + 1, a + 1 + picked.length] };
}
