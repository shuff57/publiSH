// Structured data (schema.org JSON-LD) for search engines (marketing plan, Phase 0): the business on the
// Home page, each piece on its page, each class date on the class page. Built only from what the site
// already shows or the client gave in Get started; nothing is guessed. Plain functions with no imports
// from Next.js, so tests can run them directly.
//
// Rules kept here on purpose:
// - Opening hours are listed only when EVERY line can be read (a half-read week would tell search engines
//   the shop is closed on the days that failed). "Closed" lines are left out, which is how schema.org says
//   closed.
// - The address is the one on the Home page's "Hours and location" section, else the Get started answer.
//   Never the legal mailing address (lib/sites.ts), which can be a home address the owner never put on
//   the site.
// - Without an address the business is an Organization, not a LocalBusiness: search engines treat a local
//   business without an address as an error. The page editor's Checks says what is missing (businessGaps).
// - No ratings: review stars in structured data have their own rules at Google, and are not needed.
// - The text goes inside a <script> tag, so jsonLdText escapes <, > and & (a "</script>" in someone's
//   words must not end the tag).
import type { BusinessKind } from './privacy-kinds';

type Json = Record<string, unknown>;

/** JSON for a <script type="application/ld+json">, safe to put in HTML. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** An absolute https address for a photo or page on this site, or null. */
export function absUrl(src: string | null | undefined, origin: string): string | null {
  if (!src) return null;
  if (/^https:\/\//.test(src)) return src;
  return src.startsWith('/') && !src.startsWith('//') ? `${origin}${src}` : null;
}

const clean = (s: unknown, max = 500) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// ── Opening hours ────────────────────────────────────────────────────────────────────────────

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
const DAY_WORD = /^(mon(day)?|tue(s|sday)?|wed(s|nesday)?|thu(r|rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?)\.?$/;

function dayIndex(w: string): number {
  return DAY_WORD.test(w) ? ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(w.slice(0, 3)) : -1;
}

/** "Monday – Friday", "Sat & Sun", "Weekdays", "Every day" as schema.org day names; null if it can't be read. */
export function parseDays(input: string): string[] | null {
  const v = input
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/\s+(to|through|thru|until)\s+/g, '-')
    .replace(/\s*(&|\+|\band\b)\s*/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
  if (!v) return null;
  if (/^(every ?day|daily|7 days( a week)?|all week|mon(day)?-sun(day)?)$/.test(v)) return [...DAYS];
  const out = new Set<number>();
  for (const part of v.split(/\s*[,/]\s*/)) {
    if (!part) continue;
    if (part === 'weekdays') [0, 1, 2, 3, 4].forEach((d) => out.add(d));
    else if (part === 'weekends' || part === 'weekend') [5, 6].forEach((d) => out.add(d));
    else if (part.includes('-')) {
      const [a, b, extra] = part.split(/\s*-\s*/);
      const i = dayIndex(a ?? '');
      const j = dayIndex(b ?? '');
      if (i < 0 || j < 0 || extra !== undefined) return null;
      for (let d = i; ; d = (d + 1) % 7) {
        out.add(d);
        if (d === j) break;
      }
    } else {
      const i = dayIndex(part);
      if (i < 0) return null;
      out.add(i);
    }
  }
  return out.size ? [...out].sort().map((d) => DAYS[d]) : null;
}

interface Clock {
  h: number;
  m: number;
  mer: 'am' | 'pm' | null;
}

function parseClock(t: string): Clock | null {
  const v = t.trim().replace(/\./g, '');
  if (v === 'noon') return { h: 12, m: 0, mer: 'pm' };
  if (v === 'midnight') return { h: 12, m: 0, mer: 'am' };
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(v);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (min > 59) return null;
  const mer = m[3] ? (m[3].startsWith('a') ? 'am' : 'pm') : null;
  if (mer ? h < 1 || h > 12 : h > 23) return null;
  return { h, m: min, mer };
}

const to24 = (c: Clock, mer: 'am' | 'pm' | null) => (mer === null ? c.h : (c.h % 12) + (mer === 'pm' ? 12 : 0)) * 60 + c.m;
const hhmm = (mins: number) => `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/**
 * "9 am – 5 pm", "11am-2pm, 5-9pm", "10:30 – 14:00" as opening and closing times; [] for "Closed"; null when
 * it can't be read for certain ("9-5" could be either, so it is not read).
 */
export function parseTimes(input: string): { opens: string; closes: string }[] | null {
  const v = input.toLowerCase().replace(/[–—]/g, '-').replace(/\s+(to|until|till)\s+/g, '-').replace(/\s+/g, ' ').trim();
  if (!v) return null;
  if (/^closed\.?$/.test(v)) return [];
  if (/^(open )?24 ?(hours|hrs|h)$/.test(v)) return [{ opens: '00:00', closes: '23:59' }];
  const out: { opens: string; closes: string }[] = [];
  for (const part of v.split(/\s*(?:,|&|\band\b)\s*/)) {
    const [a, b, extra] = part.split(/\s*-\s*/);
    if (!a || !b || extra !== undefined) return null;
    const open = parseClock(a);
    const close = parseClock(b);
    if (!open || !close) return null;
    let oMer = open.mer;
    const cMer = close.mer;
    if (!oMer && !cMer) {
      // Both on a 24-hour clock, or it can't be told.
      if (!(a.includes(':') || open.h > 12 || close.h > 12)) return null;
    } else if (!oMer) {
      // "11-2 pm": the opening takes the closing's half of the day unless that puts it after the closing.
      oMer = to24(open, cMer) <= to24(close, cMer) ? cMer : cMer === 'pm' ? 'am' : 'pm';
    } else if (!cMer) return null;
    const o = to24(open, oMer);
    let c = to24(close, cMer ?? oMer);
    if (c === 0) c = 24 * 60 - 1; // closes at midnight
    if (c <= o) return null;
    out.push({ opens: hhmm(o), closes: hhmm(c) });
  }
  return out;
}

export interface HoursLine {
  days: string;
  time: string;
}

/** The whole week as OpeningHoursSpecification, or null if any line can't be read (or every day is closed). */
export function openingHours(lines: HoursLine[]): Json[] | null {
  const specs: Json[] = [];
  for (const l of lines) {
    const days = parseDays(l.days);
    const times = parseTimes(l.time);
    if (!days || !times) return null;
    for (const t of times) specs.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: days, opens: t.opens, closes: t.closes });
  }
  return specs.length ? specs : null;
}

// ── Address ──────────────────────────────────────────────────────────────────────────────────

/** A typed address as PostalAddress: split into parts when it reads as a US address, else as one line. */
export function postalAddress(text: string): Json | null {
  const one = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(', ')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
  if (!one) return null;
  const m = /^(.+?),\s*([^,]+?),?\s+([A-Z]{2})\.?\s+(\d{5}(?:-\d{4})?)(?:,?\s*(?:USA|US|U\.S\.A?\.?|United States))?$/.exec(one);
  if (m) return { '@type': 'PostalAddress', streetAddress: m[1], addressLocality: m[2], addressRegion: m[3], postalCode: m[4], addressCountry: 'US' };
  return { '@type': 'PostalAddress', streetAddress: one };
}

// ── The business (Home page) ─────────────────────────────────────────────────────────────────

/** What the Home page's first "Hours and location" section says (the page editor's hours section). */
export interface HoursSection {
  hours: HoursLine[];
  address: string;
  phone: string;
  pin: { lat: number; lng: number } | null;
}

/** The parts of the Get started answers the business uses (lib/site-profile.ts). */
export interface ProfileFacts {
  tagline: string;
  phone: string;
  address: string;
  hours: HoursLine[];
  logo: string;
  photos: string[];
  /** The town or area served (Get started). Given as areaServed only when there is no street address. Optional for older callers. */
  area?: string;
}

interface DocLike {
  sections: { type: string; hidden?: boolean; content: Record<string, unknown> }[];
}

/** The first shown hours section of a page, read loosely (the editor checks it on the way in). */
export function hoursSectionOf(doc: DocLike | null | undefined, parsePin?: (v: unknown) => { lat: number; lng: number } | null): HoursSection | null {
  const sec = doc?.sections.find((s) => s.type === 'hours' && !s.hidden);
  if (!sec) return null;
  const c = sec.content;
  const hours = (Array.isArray(c.hours) ? c.hours : []).map((h: Record<string, unknown>) => ({ days: clean(h?.days, 40), time: clean(h?.time, 60) })).filter((h) => h.days);
  return { hours, address: typeof c.address === 'string' ? c.address.trim() : '', phone: clean(c.phone, 30), pin: parsePin ? parsePin(c.pin) : null };
}

/** What Checks reports for the Home page: hours or address missing, or hours written in a way search can't read. */
export function businessGaps(section: HoursSection | null, profile: Pick<ProfileFacts, 'hours' | 'address'> | null): { hours: boolean; address: boolean; unreadable: boolean } {
  const lines = section?.hours.length ? section.hours : (profile?.hours ?? []);
  const address = (section?.address || profile?.address || '').trim();
  return { hours: lines.length === 0, address: !address, unreadable: lines.length > 0 && openingHours(lines) === null };
}

const SCHEMA_TYPE: Record<BusinessKind, string> = { shops: 'Store', food: 'Restaurant', services: 'LocalBusiness', events: 'LocalBusiness' };

export interface BusinessInput {
  name: string;
  description: string;
  origin: string;
  kind: BusinessKind;
  logo: string | null;
  image: string | null;
  sameAs: string[];
  section: HoursSection | null;
  profile: ProfileFacts | null;
}

export function businessJsonLd(b: BusinessInput): Json {
  const p = b.profile;
  const address = postalAddress(b.section?.address || p?.address || '');
  const lines = b.section?.hours.length ? b.section.hours : (p?.hours ?? []);
  const hours = address ? openingHours(lines) : null;
  const phone = clean(b.section?.phone || p?.phone, 30);
  const logo = absUrl(b.logo || p?.logo, b.origin);
  const image = absUrl(b.image || p?.photos[0], b.origin);
  const out: Json = {
    '@context': 'https://schema.org',
    '@type': address ? SCHEMA_TYPE[b.kind] : 'Organization',
    '@id': `${b.origin}/#business`,
    name: clean(b.name, 120),
    url: `${b.origin}/`,
  };
  const description = clean(p?.tagline || b.description, 300);
  if (description) out.description = description;
  if (logo) out.logo = logo;
  if (image) out.image = image;
  if (phone && phone.replace(/\D/g, '').length >= 7) out.telephone = phone;
  if (address) out.address = address;
  // A business without a street address still says where it works (schema.org areaServed, as written).
  const area = clean(p?.area, 120);
  if (!address && area) out.areaServed = area;
  if (address && b.section?.pin) out.geo = { '@type': 'GeoCoordinates', latitude: b.section.pin.lat, longitude: b.section.pin.lng };
  if (hours) out.openingHoursSpecification = hours;
  if (b.sameAs.length) out.sameAs = b.sameAs;
  return out;
}

// ── A piece ──────────────────────────────────────────────────────────────────────────────────

export interface ProductInput {
  name: string;
  slug: string;
  /** The piece's own address on this site (lib/storefront.ts piecePath). Missing: /piece/<slug>. */
  path?: string;
  short: string;
  story: string;
  price: number;
  images: string[];
  /** Can be ordered now (lib/catalog-format.ts isAvailable). */
  available: boolean;
  madeToOrder: boolean;
  /** Its menu is retired (a past menu): not sold any more. */
  retired: boolean;
  origin: string;
  brand: string;
}

export function productJsonLd(p: ProductInput): Json {
  const url = `${p.origin}${p.path ?? `/piece/${encodeURIComponent(p.slug)}`}`;
  const images = p.images.map((i) => absUrl(i, p.origin)).filter((x): x is string => !!x).slice(0, 6);
  const out: Json = { '@context': 'https://schema.org', '@type': 'Product', name: clean(p.name, 150), url };
  const description = clean(p.short || p.story, 500);
  if (description) out.description = description;
  if (images.length) out.image = images;
  if (p.brand) out.brand = { '@type': 'Brand', name: clean(p.brand, 120) };
  if (Number.isFinite(p.price) && p.price > 0) {
    const availability = p.available ? (p.madeToOrder ? 'MadeToOrder' : 'InStock') : p.retired ? 'Discontinued' : 'SoldOut';
    out.offers = { '@type': 'Offer', price: p.price.toFixed(2), priceCurrency: 'USD', availability: `https://schema.org/${availability}`, url };
  }
  return out;
}

// ── A class or course ────────────────────────────────────────────────────────────────────────

export interface EventInput {
  name: string;
  slug: string;
  kind: 'class' | 'course';
  summary: string;
  description: string;
  image: string;
  priceCents: number;
  place: string;
  /** Dates to come (a class) or all of a course's dates, as stored (UTC "YYYY-MM-DD HH:MM:SS"). */
  dates: { startsAt: string; endsAt: string; online: boolean; left: number }[];
  courseLeft: number;
  open: boolean;
  origin: string;
  organizer: string;
  /** The business's own address, used when the class names no place. */
  fallbackAddress: string;
}

const iso = (sql: string) => {
  const d = new Date(`${sql.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** One Event per date still to come (a class), or one for the whole course while it can be booked. At most 10. */
export function eventsJsonLd(c: EventInput): Json[] {
  if (!c.open || !c.dates.length) return [];
  const url = `${c.origin}/classes/${encodeURIComponent(c.slug)}`;
  const image = absUrl(c.image, c.origin);
  const description = clean(c.summary || c.description, 500);
  const place = clean(c.place, 200);
  const where = (online: boolean): Json =>
    online
      ? { '@type': 'VirtualLocation', url }
      : { '@type': 'Place', name: place || clean(c.organizer, 120), ...((place || c.fallbackAddress) ? { address: postalAddress(place || c.fallbackAddress) } : {}) };
  const one = (start: string, end: string, online: boolean, left: number): Json | null => {
    const startDate = iso(start);
    const endDate = iso(end);
    if (!startDate) return null;
    const out: Json = {
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: clean(c.name, 150),
      url,
      startDate,
      ...(endDate ? { endDate } : {}),
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: `https://schema.org/${online ? 'Online' : 'Offline'}EventAttendanceMode`,
      location: where(online),
      organizer: { '@type': 'Organization', name: clean(c.organizer, 120), url: `${c.origin}/` },
      offers: {
        '@type': 'Offer',
        price: (Math.max(0, c.priceCents) / 100).toFixed(2),
        priceCurrency: 'USD',
        availability: `https://schema.org/${left > 0 ? 'InStock' : 'SoldOut'}`,
        url,
      },
    };
    if (description) out.description = description;
    if (image) out.image = [image];
    return out;
  };
  if (c.kind === 'course') {
    const first = c.dates[0];
    const last = c.dates[c.dates.length - 1];
    const e = one(first.startsAt, last.endsAt, c.dates.every((d) => d.online), c.courseLeft);
    return e ? [e] : [];
  }
  return c.dates
    .slice(0, 10)
    .map((d) => one(d.startsAt, d.endsAt, d.online, d.left))
    .filter((e): e is Json => !!e);
}
