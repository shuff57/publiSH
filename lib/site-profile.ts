// A client's answers about their business (decided 2026-12-08, after the Wix review): the "Get started"
// questionnaire in a new site's preview admin, saved as they type. "Fill this page" in the page editor
// puts the answers into the open page's draft (fillPage), where Undo takes it back and nothing goes
// live without Publish. Plain data and pure functions; the database parts are at the end. Migration 0059.
import { cleanOwnFacts, type OwnFact } from './builder/facts';
import { newSection } from './builder/ops';
import type { Content, ListItem, PageDoc, Section, SectionDefs } from './builder/types';
import { typedLine } from './text-chars';
import { cleanTour, EMPTY_TOUR, type Tour } from './make-it-yours';

export interface ProfileHours { days: string; time: string }
export interface ProfileService { name: string; text: string; price: string }
export interface ProfileFaq { q: string; a: string }
export interface ProfileReview { text: string; name: string }

export interface SiteProfile {
  name: string;
  tagline: string;
  about: string;
  audience: string;
  /** The town or area served, e.g. "Chico, CA". Checks look for it on Home; without an address it is the business's areaServed. */
  area: string;
  /**
   * Up to PHRASES_MAX things a customer would type to find them ("soy candles Chico"), or PHRASES_MAX_SEO with the SEO
   * tracking add-on (lib/seo-tracking.ts phraseBoxes). The Home page's Checks give a tip when its heading and search
   * description use none of them (lib/search-phrases.ts).
   */
  phrases: string[];
  email: string;
  phone: string;
  address: string;
  hours: ProfileHours[];
  instagram: string;
  facebook: string;
  website: string;
  /**
   * Their Google review link (Google Business Profile, "Ask for reviews"). Kept as typed (this form saves
   * while they type); lib/review-links.ts uses it only when it is one of Google's own addresses.
   */
  googleReview: string;
  logo: string;
  photos: string[];
  colours: string;
  inspiration: string;
  services: ProfileService[];
  faqs: ProfileFaq[];
  reviews: ProfileReview[];
  domain: string;
  notes: string;
  /** The client looked at their pages on a phone (they tick it; it cannot be detected). */
  phoneChecked: boolean;
  /** The client read the privacy policy chosen for their kind of business. */
  policyChecked: boolean;
  /**
   * The owner's own site facts ({lesson price} in page words; lib/builder/facts.ts). Changed only in
   * Admin → Pages → Site facts, never by Get started (its saves keep what is stored).
   */
  facts: OwnFact[];
  /**
   * "Make it yours" progress (lib/make-it-yours.ts), after the owner's first build. Changed only by
   * app/api/admin/profile/tour; Get started's answer saves keep what is stored.
   */
  tour: Tour;
}

/** Answers Admin → Pages → Site facts also changes (lib/builder/facts.ts). */
export const SITE_FACT_FIELDS = ['phone', 'email', 'address', 'hours'] as const;

export const EMPTY_PROFILE: SiteProfile = {
  name: '', tagline: '', about: '', audience: '', area: '', phrases: [], email: '', phone: '', address: '', hours: [],
  instagram: '', facebook: '', website: '', googleReview: '', logo: '', photos: [], colours: '', inspiration: '',
  services: [], faqs: [], reviews: [], domain: '', notes: '', phoneChecked: false, policyChecked: false, facts: [], tour: EMPTY_TOUR,
};

/** Text answers and their limits (characters). */
export const TEXT_MAX: Record<string, number> = {
  name: 90, tagline: 200, about: 3000, audience: 400, area: 120, email: 254, phone: 30, address: 200,
  instagram: 200, facebook: 200, website: 200, googleReview: 300, colours: 300, inspiration: 1000, domain: 120, notes: 2000,
};
export const LIST_MAX = { hours: 10, photos: 24, services: 60, faqs: 30, reviews: 12 } as const;
/** Search phrases anyone can type in Get started; each is cut to PHRASE_MAX characters. */
export const PHRASES_MAX = 3;
/**
 * With the SEO tracking add-on (owner, 2026-12-12): up to 10, the phrases whose Google ranking is checked each month.
 * Also the most a saved profile ever holds, so reading one back never drops phrases saved while the add-on was on.
 */
export const PHRASES_MAX_SEO = 10;
export const PHRASE_MAX = 80;
const ITEM_MAX = { days: 40, time: 60, name: 80, text: 200, price: 30, q: 160, a: 1500, reviewText: 500, reviewName: 60 };

const s = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/**
 * Cleans what the questionnaire sends: every answer trimmed and cut to its limit, lists capped, photos
 * only from this site's own uploads (`isImage`). Unknown keys are dropped. Never throws. `phrasesMax`: how many search
 * phrases are kept, PHRASES_MAX unless the caller knows more are allowed (a saved profile read back: PHRASES_MAX_SEO).
 */
export function cleanProfile(raw: unknown, isImage: (u: string) => boolean, phrasesMax: number = PHRASES_MAX): SiteProfile {
  const o = obj(raw);
  const out: SiteProfile = { ...EMPTY_PROFILE };
  for (const [k, max] of Object.entries(TEXT_MAX)) (out as unknown as Record<string, unknown>)[k] = s(o[k], max);
  const img = (v: unknown) => {
    const u = s(v, 500);
    return u && isImage(u) ? u : '';
  };
  out.logo = img(o.logo);
  out.photos = arr(o.photos).map(img).filter(Boolean).slice(0, LIST_MAX.photos);
  out.hours = arr(o.hours).map((h) => ({ days: s(obj(h).days, ITEM_MAX.days), time: s(obj(h).time, ITEM_MAX.time) })).filter((h) => h.days || h.time).slice(0, LIST_MAX.hours);
  out.services = arr(o.services)
    .map((x) => ({ name: s(obj(x).name, ITEM_MAX.name), text: s(obj(x).text, ITEM_MAX.text), price: s(obj(x).price, ITEM_MAX.price) }))
    .filter((x) => x.name || x.text || x.price)
    .slice(0, LIST_MAX.services);
  out.faqs = arr(o.faqs).map((x) => ({ q: s(obj(x).q, ITEM_MAX.q), a: s(obj(x).a, ITEM_MAX.a) })).filter((x) => x.q || x.a).slice(0, LIST_MAX.faqs);
  out.reviews = arr(o.reviews).map((x) => ({ text: s(obj(x).text, ITEM_MAX.reviewText), name: s(obj(x).name, ITEM_MAX.reviewName) })).filter((x) => x.text).slice(0, LIST_MAX.reviews);
  // The town and the phrases are matched against page words (lib/search-phrases.ts): one line each, with no
  // control, zero-width or bidi characters that would hide a difference.
  out.area = typedLine(out.area);
  // Empty and repeated ones (any case) dropped; stops once `phrasesMax` are kept.
  const phrases: string[] = [];
  const most = Math.min(Math.max(0, Math.floor(phrasesMax)), PHRASES_MAX_SEO);
  for (const v of arr(o.phrases)) {
    if (phrases.length >= most) break;
    const t = typedLine(s(v, 500)).slice(0, PHRASE_MAX).trim();
    if (t && !phrases.some((x) => x.toLowerCase() === t.toLowerCase())) phrases.push(t);
  }
  out.phrases = phrases;
  out.phoneChecked = o.phoneChecked === true;
  out.policyChecked = o.policyChecked === true;
  // One by one, so a fact that no longer passes leaves the others alone.
  for (const f of arr(o.facts)) {
    const r = cleanOwnFacts([...out.facts, f]);
    if (r.ok) out.facts = r.facts;
  }
  out.tour = cleanTour(o.tour);
  return out;
}

// The guided setup has four optional groups, followed by review and notification.
export function setupAnswers(p: SiteProfile): boolean[] {
  return [
    p.name || p.tagline || p.about || p.audience || p.area || p.phrases.some(phrase => phrase.trim()),
    p.logo || p.photos.length || p.colours || p.inspiration,
    p.services.length || p.hours.length || p.reviews.length || p.faqs.length,
    p.email || p.phone || p.address || p.instagram || p.facebook || p.website || p.googleReview || p.domain || p.notes,
  ].map(Boolean);
}

/** The questions that count towards "7 of 12 answered". */
const COUNTED: ((p: SiteProfile) => boolean)[] = [
  (p) => !!p.name,
  (p) => !!p.tagline,
  (p) => !!p.about,
  (p) => !!p.audience,
  (p) => !!(p.email || p.phone),
  (p) => !!p.address || !!p.area,
  (p) => p.hours.length > 0,
  (p) => !!(p.instagram || p.facebook || p.website),
  (p) => !!p.logo,
  (p) => p.photos.length > 0,
  (p) => p.services.length > 0,
  (p) => p.faqs.length > 0 || p.reviews.length > 0,
];

export function profileProgress(p: SiteProfile): { answered: number; total: number } {
  return { answered: COUNTED.filter((f) => f(p)).length, total: COUNTED.length };
}

// ── Fill a page from the answers ─────────────────────────────────────────────────────────────

/** Sections a fill may add, in this order, when the page has none of the kind. */
const ADDABLE = ['priceList', 'hours', 'gallery', 'reviews', 'faq'] as const;
/** New sections go before these closing sections, else at the end. */
const CLOSERS = new Set(['cta', 'contact', 'newsletter', 'buttons']);

export interface FillResult {
  doc: PageDoc;
  /** Section labels filled, and labels added, for the editor's note. */
  filled: string[];
  added: string[];
}

const list = (c: Content, k: string) => (Array.isArray(c[k]) ? (c[k] as ListItem[]) : []);

/**
 * The page with the answers put in. Safe to run twice: the first section of each kind is filled and
 * a kind is added only when the page has none. Only fields with an answer change; a photo or words
 * already there are never blanked. Lists the client answered (prices, hours, questions, reviews,
 * photos) replace the template's sample items.
 */
export function fillPage(doc: PageDoc, p: SiteProfile, defs: SectionDefs): FillResult {
  const sections = doc.sections.map((x) => ({ ...x, content: { ...x.content } }));
  const filled = new Set<string>();
  const added: string[] = [];
  const first = (type: string) => sections.find((x) => x.type === type && !x.hidden);
  const put = (sec: Section, key: string, value: string, max: number) => {
    if (!value || !(key in sec.content)) return;
    const v = value.slice(0, max);
    if (sec.content[key] === v) return;
    sec.content[key] = v;
    filled.add(defs[sec.type]?.label ?? sec.type);
  };
  const putList = (sec: Section, key: string, items: ListItem[]) => {
    if (!items.length) return;
    if (JSON.stringify(list(sec.content, key)) === JSON.stringify(items)) return;
    sec.content[key] = items;
    filled.add(defs[sec.type]?.label ?? sec.type);
  };

  // The opening: name and tagline, and the first photo where there is none.
  const firstVisible = sections.find((x) => !x.hidden);
  const opening = firstVisible?.type === 'scene' && firstVisible.content.heading === 'overlay' ? firstVisible : first('hero');
  if (opening) {
    put(opening, 'title', p.name, 90);
    put(opening, 'text', p.tagline, 300);
    if (!opening.content.image && p.photos[0]) put(opening, 'image', p.photos[0], 500);
  }
  // The story: the first words-and-paragraphs section after the opening.
  const openingAt = opening ? sections.indexOf(opening) : -1;
  const story = sections.find((x, i) => i > openingAt && !x.hidden && (x.type === 'text' || x.type === 'imageText'));
  if (story) {
    put(story, 'body', p.about, 4000);
    if (story.type === 'imageText' && !story.content.image && p.photos[1]) put(story, 'image', p.photos[1], 500);
  }

  const items = {
    priceList: p.services.map((x) => ({ heading: '', name: x.name || 'Untitled', text: x.text, price: x.price })),
    faq: p.faqs.filter((x) => x.q && x.a).map((x) => ({ q: x.q, a: x.a })),
    reviews: p.reviews.map((x) => ({ text: x.text, name: x.name, detail: '', stars: '' })),
    gallery: p.photos.map((image) => ({ image, alt: '', caption: '' })),
  };
  const hoursAnswered = p.hours.length > 0 || !!p.address || !!p.phone;
  const wanted: Record<(typeof ADDABLE)[number], boolean> = {
    priceList: items.priceList.length > 0,
    hours: hoursAnswered,
    gallery: items.gallery.length >= 3,
    reviews: items.reviews.length > 0,
    faq: items.faq.length > 0,
  };
  for (const type of ADDABLE) {
    let sec = first(type);
    if (!sec) {
      if (!wanted[type] || !defs[type]) continue;
      sec = newSection(defs[type]);
      const at = sections.findIndex((x, i) => i > openingAt && CLOSERS.has(x.type));
      sections.splice(at < 0 ? sections.length : at, 0, sec);
      added.push(defs[type].label);
      // A new section's sample hours are made up: without the client's own, it starts with none.
      if (type === 'hours' && !p.hours.length) sec.content.hours = [];
    }
    if (type === 'hours') {
      putList(sec, 'hours', p.hours.map((h) => ({ days: h.days, time: h.time })));
      put(sec, 'address', p.address, 200);
      put(sec, 'phone', p.phone, 30);
    } else if (type === 'gallery') {
      const existing = new Map(list(sec.content, 'photos').map((photo) => [photo.image, photo]));
      putList(sec, 'photos', items.gallery.map((photo) => existing.get(photo.image) ?? photo));
    } else {
      putList(sec, 'items', items[type]);
    }
  }
  for (const label of added) filled.delete(label);
  return { doc: { ...doc, sections }, filled: [...filled], added };
}

// ── The database ─────────────────────────────────────────────────────────────────────────────

export interface StoredProfile {
  profile: SiteProfile;
  updatedAt: string | null;
  submittedAt: string | null;
  /** The read failed: the answers shown are empty, not the real ones, so nothing should be saved from them. */
  failed?: boolean;
}

/** The stored answers for a save to build on: null when there are none or they can't be read (never throws). */
export async function storedForSave(db: D1Database, isImage: (u: string) => boolean): Promise<SiteProfile | null> {
  const row = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>();
  if (!row) return null;
  try {
    return cleanProfile(JSON.parse(row.data), isImage, PHRASES_MAX_SEO);
  } catch {
    return null;
  }
}

export async function getProfile(db: D1Database, isImage: (u: string) => boolean): Promise<StoredProfile> {
  try {
    const row = await db.prepare('SELECT data, updated_at, submitted_at FROM site_profile WHERE id = 1').first<{ data: string; updated_at: string; submitted_at: string | null }>();
    if (row) return { profile: cleanProfile(JSON.parse(row.data), isImage, PHRASES_MAX_SEO), updatedAt: row.updated_at, submittedAt: row.submitted_at };
  } catch (err) {
    console.error('[profile] read failed', err);
    return { profile: { ...EMPTY_PROFILE }, updatedAt: null, submittedAt: null, failed: true };
  }
  return { profile: { ...EMPTY_PROFILE }, updatedAt: null, submittedAt: null };
}

export async function saveProfile(db: D1Database, p: SiteProfile, preserveGoogleReview = false): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_profile (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET data = json_set(excluded.data,
         '$.tour', json(CASE WHEN json_valid(site_profile.data)
           THEN CASE WHEN json_type(site_profile.data, '$.tour') = 'object'
             THEN json_extract(site_profile.data, '$.tour') ELSE json_extract(excluded.data, '$.tour') END
           ELSE json_extract(excluded.data, '$.tour') END),
         '$.googleReview', CASE WHEN ? AND json_valid(site_profile.data)
           THEN COALESCE(json_extract(site_profile.data, '$.googleReview'), json_extract(excluded.data, '$.googleReview'))
           ELSE json_extract(excluded.data, '$.googleReview') END), updated_at = CURRENT_TIMESTAMP`
    )
    .bind(JSON.stringify(p), preserveGoogleReview ? 1 : 0)
    .run();
}

/** Records an accepted setup notification, at most once per hour. */
export async function markSubmitted(db: D1Database): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE site_profile SET submitted_at = CURRENT_TIMESTAMP
        WHERE id = 1 AND (submitted_at IS NULL OR submitted_at < datetime('now', '-1 hour'))
        RETURNING id`
    )
    .first<{ id: number }>();
  return !!r;
}
