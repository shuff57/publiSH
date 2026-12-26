// The page editor's Checks (decided 2026-12-08, after the Wix review): what could leave a visitor out
// or keep the page from being found, worked out from the draft as it is typed. "fix" findings come up
// again before Publish, which then asks whether to publish anyway; it never refuses.
import { readSpot, readingOrder } from '@/lib/builder/canvas';
import { getPath, linksTo, sectionName } from '@/lib/builder/ops';
import { isShowing, showLabel, showPhase } from '@/lib/builder/when';
import type { LinkValue, PageCheck, PageDoc, Section } from '@/lib/builder/types';
import { firstPhoto } from '@/lib/page-meta-photo';
import { overlap, parseArea } from '@/lib/builder/area';
import { searchTerms, usesAnyTerm } from '@/lib/search-phrases';
import { RETIRED_STARTER_COPY } from './retired-starter';
import { businessGaps, hoursSectionOf, type ProfileFacts } from '@/lib/structured-data';
import { HEADING_FIELD, OWNS_H1, SECTION_DEFS } from './defs';

/** The page's own search details, when it has them (Page settings), and how to open those settings. */
export interface PageMetaForChecks {
  description: string;
  shareImage: string;
  openSettings: () => void;
  /** "Hide this page from search" is on (Page settings). On Home (`business` given) Checks gives a tip. */
  noindex?: boolean;
}

/**
 * The Home page only: the Get started answers its business details fall back to (lib/structured-data.ts),
 * so Checks can say when search engines won't get opening hours or an address.
 */
export interface BusinessForChecks {
  profile: Pick<ProfileFacts, 'hours' | 'address'> | null;
  /** The Get started town or area and search phrases (lib/search-phrases.ts): a tip when Home uses none of them. */
  search?: { area: string; phrases: string[] };
}

/** Longer than this, search results cut the description short. */
export const DESCRIPTION_MAX = 160;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isLink = (v: unknown): v is LinkValue => !!v && typeof v === 'object' && 'href' in v && 'label' in v;

/** Photo fields whose description lives next to them (image key → description key). */
const PHOTO_ALT: Record<string, [string, string][]> = {
  hero: [['image', 'imageAlt']],
  imageText: [['image', 'imageAlt']],
  photo: [['image', 'imageAlt']],
  scene: [['image', 'imageAlt']],
};
/** Of those, the ones that may be only decoration (the field's help says to leave it empty then). */
const MAY_DECORATE = new Set(['hero']);

export function missingPhotoFields(sec: Section) {
  const gallery = sec.type === 'gallery' && Array.isArray(sec.content.photos) ? sec.content.photos : [];
  const pieces = sec.type === 'canvas' && Array.isArray(sec.content.pieces) ? sec.content.pieces : [];
  const fields = [
    ...pieces.flatMap((p, i) => ((p as { kind?: unknown }).kind === 'photo' ? [{ imagePath: `pieces.${i}.image`, path: `pieces.${i}.imageAlt`, checkKey: 'pieces', optional: false }] : [])),
    ...(PHOTO_ALT[sec.type] ?? []).map(([imagePath, path]) => ({ imagePath, path, checkKey: path, optional: MAY_DECORATE.has(sec.type) })),
    ...gallery.map((_, i) => ({ imagePath: `photos.${i}.image`, path: `photos.${i}.alt`, checkKey: 'photos', optional: false })),
  ];
  return fields.flatMap((field) => {
    const image = str(getPath(sec.content, field.imagePath));
    return image && !str(getPath(sec.content, field.path)) ? [{ ...field, image }] : [];
  });
}

function photoChecks(sec: Section, name: string): PageCheck[] {
  const out: PageCheck[] = [];
  const missingFields = missingPhotoFields(sec);
  for (const { checkKey, optional } of missingFields.filter((field) => field.checkKey !== 'photos' && field.checkKey !== 'pieces')) {
    out.push({
      id: `${sec.id}:${checkKey}`,
      level: optional ? 'tip' : 'fix',
      text: optional
        ? `The photo in “${name}” has no description. Add one unless it is only decoration.`
        : `The photo in “${name}” has no description, so people who can’t see it miss what it shows.`,
      section: sec.id,
    });
  }
  const missing = missingFields.filter((field) => field.checkKey === 'photos' || field.checkKey === 'pieces').length;
  if (missing) {
    out.push({
      id: `${sec.id}:photos`,
      level: 'fix',
      text: `${missing === 1 ? 'One photo' : `${missing} photos`} in “${name}” ${missing === 1 ? 'has' : 'have'} no description.`,
      section: sec.id,
    });
  }
  // Logos are read out by their name.
  if (sec.type === 'features' && sec.layout.style === 'logos') {
    const unnamed = (Array.isArray(sec.content.items) ? sec.content.items : []).filter((it) => str(it.image) && !str(it.title)).length;
    if (unnamed) out.push({ id: `${sec.id}:logos`, level: 'fix', text: `${unnamed === 1 ? 'A logo' : `${unnamed} logos`} in “${name}” ${unnamed === 1 ? 'has' : 'have'} no name.`, section: sec.id });
  }
  return out;
}

/** Fields that often hold example instructions in the original template. */
const STARTER_COPY_FIELDS = new Set(['text', 'body', 'lede', 'detail', 'a', 'caption']);

export function starterCopyFields(content: Section['content'], starter: Section['content']) {
  const matches = (key: string, value: unknown, sample: unknown): value is string =>
    STARTER_COPY_FIELDS.has(key) && typeof value === 'string' && value.trim().length >= 12 && (value === sample || RETIRED_STARTER_COPY.has(value));
  return Object.entries(content).flatMap(([key, value]) => {
    const sample = starter[key];
    if (matches(key, value, sample)) return [{ path: key, value }];
    if (!Array.isArray(value) || !Array.isArray(sample)) return [];
    return value.flatMap((item, i) => Object.entries(item).flatMap(([field, text]) =>
      matches(field, text, sample[i]?.[field]) ? [{ path: `${key}.${i}.${field}`, value: text }] : [],
    ));
  });
}

/** Shows where the imported draft still needs words or descriptions from the owner. */
export function importedPageReview(doc: PageDoc, starter?: PageDoc) {
  const originals = new Map(starter?.sections.map((section) => [section.id, section]));
  return doc.sections.flatMap((section) => {
    if (section.hidden) return [];
    const name = sectionName(section, SECTION_DEFS);
    const original = originals.get(section.id);
    const copy = original?.type === section.type && starterCopyFields(section.content, original.content).length > 0;
    const photos = photoChecks(section, name).filter((check) => check.id.endsWith(':imageAlt') || check.id.endsWith(':photos'));
    if (!copy && !photos.length) return [];
    return [{ id: section.id, name, copy, photos }];
  });
}

/** Scene spots that cover each other a lot: on a phone, a finger cannot tell them apart. */
function sceneChecks(sec: Section, name: string): PageCheck[] {
  if (sec.type !== 'scene') return [];
  const spots = (Array.isArray(sec.content.spots) ? sec.content.spots : []).map((sp) => ({ label: str(isLink(sp.link) ? sp.link.label : ''), area: parseArea(sp.area) }));
  const out: PageCheck[] = [];
  for (let i = 0; i < spots.length; i++) {
    for (let j = i + 1; j < spots.length; j++) {
      const [a, b] = [spots[i], spots[j]];
      if (a.area && b.area && overlap(a.area, b.area) > 0.25) {
        out.push({ id: `${sec.id}:overlap${i}-${j}`, level: 'tip', text: `In “${name}”, the spots “${a.label || i + 1}” and “${b.label || j + 1}” cover much of each other. Move them apart so each is easy to tap.`, section: sec.id });
      }
    }
  }
  return out;
}

/** Buttons and links with words but nowhere to go (top level and inside lists). */
function linkChecks(sec: Section, name: string): PageCheck[] {
  const links: LinkValue[] = [];
  for (const v of Object.values(sec.content)) {
    if (isLink(v)) links.push(v);
    else if (Array.isArray(v)) for (const it of v) for (const w of Object.values(it)) if (isLink(w)) links.push(w);
  }
  return links
    .filter((l) => str(l.label) && !str(l.href))
    .map((l, i) => ({ id: `${sec.id}:link${i}`, level: 'fix' as const, text: `The button “${str(l.label)}” in “${name}” goes nowhere yet.`, section: sec.id }));
}

/** A one-off dated section whose last day has passed: still on the page, but nobody sees it. */
function endedCheck(sec: Section, name: string, now: string): PageCheck[] {
  if (!sec.show || showPhase(sec.show, now) !== 'ended') return [];
  return [{ id: `${sec.id}:ended`, level: 'tip', text: `“${name}” has ended (${showLabel(sec.show, now)}), so visitors no longer see it. Remove it, or give it new days.`, section: sec.id }];
}

/** Old addresses that now send visitors to a page (lib/redirects.ts movedLinks), and how to fix a link. */
export interface MovedForChecks {
  list: { from: string; to: string }[];
  /** Points the page's links from `from` at `to` (in the draft: one undo step). */
  relink: (from: string, to: string) => void;
}

/** Links to an old address still work (visitors are sent on), but go straight there with one click. */
function movedChecks(sec: Section, name: string, moved: MovedForChecks): PageCheck[] {
  return moved.list.flatMap(({ from, to }) => {
    const words = linksTo(sec, from);
    if (!words.length) return [];
    const what = words.length === 1 ? `The link “${words[0]}”` : `${words.length} links`;
    return [
      {
        id: `${sec.id}:moved:${from}`,
        level: 'tip' as const,
        text: `${what} in “${name}” ${words.length === 1 ? 'goes' : 'go'} to ${from}, an old address. Visitors are sent on to ${to}; pointing the link there skips the extra step.`,
        section: sec.id,
        fix: { label: `Use ${to}`, run: () => moved.relink(from, to) },
      },
    ];
  });
}

/** A free canvas's heading words: it keeps them in its pieces. */
function canvasHeading(s: Section): string {
  const pieces = s.type === 'canvas' && Array.isArray(s.content.pieces) ? (s.content.pieces as { kind?: unknown; text?: unknown }[]) : [];
  // The same order the page draws them in (FreeCanvas.tsx), so this is the heading that becomes the h1.
  const order = s.content.order === 'list' ? pieces.map((_, i) => i) : readingOrder(pieces.map((p) => readSpot((p as { at?: unknown }).at)));
  return str(order.map((i) => pieces[i]).find((p) => p.kind === 'heading' && p.text)?.text);
}

/**
 * The words of the page's main heading (h1) as render.tsx mainHeadingId picks it: null when a page part
 * owns it (its words come from the shop, not the page) or nothing has a heading.
 */
function mainHeadingText(shown: Section[]): string | null {
  if (shown.some((s) => OWNS_H1.has(s.type))) return null;
  for (const s of shown) {
    const f = HEADING_FIELD[s.type];
    if (f && str(s.content[f])) return str(s.content[f]);
    if (canvasHeading(s)) return canvasHeading(s);
  }
  return null;
}

/** `now`: the minute on the site's clock (lib/builder/when.ts localNow), for sections shown between dates. */
export function pageChecks(doc: PageDoc, meta?: PageMetaForChecks, business?: BusinessForChecks, moved?: MovedForChecks, now?: string): PageCheck[] {
  const shown = doc.sections.filter((s) => !s.hidden);
  const out: PageCheck[] = [];
  for (const sec of shown) {
    const name = sectionName(sec, SECTION_DEFS);
    out.push(...photoChecks(sec, name), ...linkChecks(sec, name), ...sceneChecks(sec, name), ...(moved?.list.length ? movedChecks(sec, name, moved) : []), ...(now ? endedCheck(sec, name, now) : []));
  }

  // The page's heading counts only when visitors see it now (a dated Hero outside its days does not).
  const seen = now ? shown.filter((s) => isShowing(s, now)) : shown;
  const hasHeading = seen.some((s) => OWNS_H1.has(s.type) || (HEADING_FIELD[s.type] && str(s.content[HEADING_FIELD[s.type]])) || canvasHeading(s));
  if (shown.length && !hasHeading) {
    out.push({ id: 'heading', level: 'tip', text: 'Nothing on the page has a heading. Search engines and screen readers use the first one to tell what the page is about.' });
  }

  if (meta) {
    const d = meta.description.trim();
    const settings = { label: 'Page settings', run: meta.openSettings };
    if (!d) out.push({ id: 'description', level: 'tip', text: 'Add a search description: the line under the page’s name in search results.', fix: settings });
    else if (d.length > DESCRIPTION_MAX) out.push({ id: 'description', level: 'tip', text: `The search description is ${d.length} characters; search results cut it after about ${DESCRIPTION_MAX}.`, fix: settings });
    if (!meta.shareImage && !firstPhoto(doc)) {
      out.push({ id: 'share', level: 'tip', text: 'Add a share picture: links to this page in messages and posts show it.', fix: settings });
    }
    if (meta.noindex && business) {
      out.push({ id: 'hidden', level: 'tip', text: 'Your Home page is hidden from search, so search engines may not find your site at all. Turn it off in Page settings unless that is what you want.', fix: settings });
    }
  }

  // The Home page's main heading and search description: do they say what customers search for?
  if (business?.search) {
    const terms = searchTerms(business.search.phrases, business.search.area);
    const h1 = mainHeadingText(seen);
    const description = meta?.description.trim() ?? '';
    const texts = [...(h1 ? [h1] : []), description];
    if (terms.length && !usesAnyTerm(texts, terms)) {
      const hasPhrases = searchTerms(business.search.phrases, '').length > 0;
      const hasArea = searchTerms([], business.search.area).length > 0;
      const what = hasPhrases && hasArea ? 'your search phrases or your town' : hasPhrases ? 'your search phrases' : 'your town or area';
      out.push({
        id: 'phrases',
        level: 'tip',
        // When a page part owns the heading (the current menu's name, say), its words aren't known here: only the description is judged.
        text: seen.some((s) => OWNS_H1.has(s.type))
          ? `The search description doesn’t use ${what} (from Get started). Putting one in helps the right people find you.`
          : `The main heading and search description don’t use ${what} (from Get started). Putting one in either helps the right people find you.`,
        ...(meta ? { fix: { label: 'Page settings', run: meta.openSettings } } : {}),
      });
    }
  }

  // Search engines show a local business with its hours and address (lib/structured-data.ts). Tips only:
  // a shop that is online only has no address to give.
  if (business) {
    const gap = businessGaps(hoursSectionOf(doc), business.profile);
    const where = 'Add them in Get started, or with an “Hours and location” section on this page.';
    if (gap.hours && gap.address) out.push({ id: 'business', level: 'tip', text: `Search engines can’t show your opening hours or address yet. ${where}` });
    else if (gap.address) out.push({ id: 'business', level: 'tip', text: `Search engines can’t show your address yet, so they won’t list you as a local business. ${where.replace('them', 'it')}` });
    else if (gap.hours) out.push({ id: 'business', level: 'tip', text: `Search engines can’t show your opening hours yet. ${where}` });
    else if (gap.unreadable) {
      out.push({ id: 'business-hours', level: 'tip', text: 'Search engines can’t read your opening hours. Write each line like “Monday – Friday” and “9 AM to 5 PM”, or “Closed”.' });
    }
  }
  return out;
}
