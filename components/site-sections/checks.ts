// The page editor's Checks (decided 2026-12-08, after the Wix review): what could leave a visitor out
// or keep the page from being found, worked out from the draft as it is typed. "fix" findings come up
// again before Publish, which then asks whether to publish anyway; it never refuses.
import { sectionName } from '@/lib/builder/ops';
import type { LinkValue, PageCheck, PageDoc, Section } from '@/lib/builder/types';
import { firstPhoto } from '@/lib/page-meta-photo';
import { overlap, parseArea } from '@/lib/builder/area';
import { businessGaps, hoursSectionOf, type ProfileFacts } from '@/lib/structured-data';
import { HEADING_FIELD, OWNS_H1, SECTION_DEFS } from './defs';

/** The page's own search details, when it has them (Page settings), and how to open those settings. */
export interface PageMetaForChecks {
  description: string;
  shareImage: string;
  openSettings: () => void;
}

/**
 * The Home page only: the Get started answers its business details fall back to (lib/structured-data.ts),
 * so Checks can say when search engines won't get opening hours or an address.
 */
export interface BusinessForChecks {
  profile: Pick<ProfileFacts, 'hours' | 'address'> | null;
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

function photoChecks(sec: Section, name: string): PageCheck[] {
  const out: PageCheck[] = [];
  for (const [img, alt] of PHOTO_ALT[sec.type] ?? []) {
    if (str(sec.content[img]) && !str(sec.content[alt])) {
      out.push({
        id: `${sec.id}:${alt}`,
        level: MAY_DECORATE.has(sec.type) ? 'tip' : 'fix',
        text: MAY_DECORATE.has(sec.type)
          ? `The photo in “${name}” has no description. Add one unless it is only decoration.`
          : `The photo in “${name}” has no description, so people who can’t see it miss what it shows.`,
        section: sec.id,
      });
    }
  }
  const items = Array.isArray(sec.content.photos) ? sec.content.photos : [];
  const missing = sec.type === 'gallery' ? items.filter((p) => str(p.image) && !str(p.alt)).length : 0;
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

export function pageChecks(doc: PageDoc, meta?: PageMetaForChecks, business?: BusinessForChecks): PageCheck[] {
  const shown = doc.sections.filter((s) => !s.hidden);
  const out: PageCheck[] = [];
  for (const sec of shown) {
    const name = sectionName(sec, SECTION_DEFS);
    out.push(...photoChecks(sec, name), ...linkChecks(sec, name), ...sceneChecks(sec, name));
  }

  const hasHeading = shown.some((s) => OWNS_H1.has(s.type) || (HEADING_FIELD[s.type] && str(s.content[HEADING_FIELD[s.type]])));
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
      out.push({ id: 'business-hours', level: 'tip', text: 'Search engines can’t read your opening hours. Write each line like “Monday – Friday” and “9 am – 5 pm”, or “Closed”.' });
    }
  }
  return out;
}
