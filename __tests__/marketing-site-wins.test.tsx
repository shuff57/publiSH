// Marketing plan, Phase 0, part 1 ("site wins"): structured data for search engines (the business, pieces,
// classes), the social links setting and its footer icons, the Checks tip for missing hours or address, and
// the Links page starter.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));

const sd = await import('@/lib/structured-data');
const social = await import('@/lib/social-links');
const { homeJsonLd } = await import('@/lib/structured-data-site');
const { pageChecks } = await import('@/components/site-sections/checks');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { STARTERS, starterDoc } = await import('@/components/site-sections/defaults');
const { validateDoc } = await import('@/lib/builder/validate');
const { newSection } = await import('@/lib/builder/ops');
const { default: PageView } = await import('@/components/site-sections/render');
const { default: Footer } = await import('@/components/Footer');
const { default: JsonLd } = await import('@/components/JsonLd');
const { site } = await import('@/lib/site');
const socialRoute = await import('@/app/api/admin/social-links/route');
const pagesRoute = await import('@/app/api/admin/pages/route');
const store = await import('@/lib/builder/store');

const db = () => d1(sqlite);
const ORIGIN = 'https://shop.example.com';
const req = (method: string, url: string, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  social.resetSocialCache();
});

const profile = (o: Record<string, unknown>) =>
  sqlite.prepare("INSERT INTO site_profile (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)").run(JSON.stringify(o));

describe('structured data is safe inside a script tag', () => {
  it('escapes <, > and & so typed words can never end the tag', () => {
    const text = sd.jsonLdText({ about: '</script><script>alert(1)</script> & more', line: 'a b' });
    expect(text).not.toContain('<');
    expect(text).not.toContain('>');
    expect(text).not.toContain('&');
    expect(text).not.toContain(' ');
    // Still the same data once parsed.
    expect(JSON.parse(text)).toEqual({ about: '</script><script>alert(1)</script> & more', line: 'a b' });
  });

  it('the component renders one script whose text has no closing tag in it', () => {
    const html = renderToStaticMarkup(<JsonLd data={{ name: 'Shop </script><img src=x onerror=alert(1)>' }} />);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain('<img');
    expect(renderToStaticMarkup(<JsonLd data={null} />)).toBe('');
    expect(renderToStaticMarkup(<JsonLd data={[]} />)).toBe('');
  });
});

describe('opening hours are read only when every line is certain', () => {
  it('reads day words, ranges and groups', () => {
    expect(sd.parseDays('Monday – Friday')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
    expect(sd.parseDays('Sat & Sun')).toEqual(['Saturday', 'Sunday']);
    expect(sd.parseDays('Fri - Mon')).toEqual(['Monday', 'Friday', 'Saturday', 'Sunday']);
    expect(sd.parseDays('Weekdays')).toHaveLength(5);
    expect(sd.parseDays('Every day')).toHaveLength(7);
    expect(sd.parseDays('Tues, Thurs')).toEqual(['Tuesday', 'Thursday']);
    expect(sd.parseDays('Holidays')).toBeNull();
    expect(sd.parseDays('')).toBeNull();
  });

  it('reads times, and refuses the ones that could mean two things', () => {
    expect(sd.parseTimes('9 am – 5 pm')).toEqual([{ opens: '09:00', closes: '17:00' }]);
    expect(sd.parseTimes('10:30am-2pm, 5-9 pm')).toEqual([{ opens: '10:30', closes: '14:00' }, { opens: '17:00', closes: '21:00' }]);
    expect(sd.parseTimes('11-2 pm')).toEqual([{ opens: '11:00', closes: '14:00' }]);
    expect(sd.parseTimes('9:00 - 17:00')).toEqual([{ opens: '09:00', closes: '17:00' }]);
    expect(sd.parseTimes('5 pm to midnight')).toEqual([{ opens: '17:00', closes: '23:59' }]);
    expect(sd.parseTimes('noon - 8 pm')).toEqual([{ opens: '12:00', closes: '20:00' }]);
    expect(sd.parseTimes('Closed')).toEqual([]);
    expect(sd.parseTimes('9-5')).toBeNull();
    expect(sd.parseTimes('by appointment')).toBeNull();
    expect(sd.parseTimes('5 pm - 9 am')).toBeNull();
  });

  it('one unreadable line drops all the hours, and closed days are left out', () => {
    const week = [
      { days: 'Monday – Friday', time: '9 am – 5 pm' },
      { days: 'Saturday', time: '10 am – 2 pm' },
      { days: 'Sunday', time: 'Closed' },
    ];
    const spec = sd.openingHours(week)!;
    expect(spec).toHaveLength(2);
    expect(spec[0]).toEqual({ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '09:00', closes: '17:00' });
    expect(sd.openingHours([...week, { days: 'Holidays', time: 'varies' }])).toBeNull();
    expect(sd.openingHours([{ days: 'Sunday', time: 'Closed' }])).toBeNull();
  });

  it('splits a US address, and keeps any other as one line', () => {
    expect(sd.postalAddress('12 Main St, Suite 4\nChico, CA 95928')).toEqual({
      '@type': 'PostalAddress', streetAddress: '12 Main St, Suite 4', addressLocality: 'Chico', addressRegion: 'CA', postalCode: '95928', addressCountry: 'US',
    });
    expect(sd.postalAddress('Market stall 7, Old Town')).toEqual({ '@type': 'PostalAddress', streetAddress: 'Market stall 7, Old Town' });
    expect(sd.postalAddress('  ')).toBeNull();
  });
});

describe('the business on the Home page', () => {
  const base = { name: 'Corner Shop', description: 'Small things.', origin: ORIGIN, kind: 'shops' as const, logo: '/logo.svg', image: null, sameAs: [], section: null, profile: null };
  const hoursSection = { hours: [{ days: 'Mon - Fri', time: '9 am - 5 pm' }], address: '12 Main St, Chico, CA 95928', phone: '(530) 555-0100', pin: { lat: 39.7, lng: -121.8 } };

  it('is a Store, Restaurant or LocalBusiness by kind, with the page’s own hours, address, phone and map pin', () => {
    const b = sd.businessJsonLd({ ...base, section: hoursSection, sameAs: ['https://www.instagram.com/corner'] });
    expect(b['@type']).toBe('Store');
    expect(b.address).toMatchObject({ addressLocality: 'Chico', postalCode: '95928' });
    expect(b.telephone).toBe('(530) 555-0100');
    expect(b.geo).toEqual({ '@type': 'GeoCoordinates', latitude: 39.7, longitude: -121.8 });
    expect(b.openingHoursSpecification).toHaveLength(1);
    expect(b.sameAs).toEqual(['https://www.instagram.com/corner']);
    expect(b.logo).toBe(`${ORIGIN}/logo.svg`);
    expect(b.url).toBe(`${ORIGIN}/`);
    expect(sd.businessJsonLd({ ...base, kind: 'food', section: hoursSection })['@type']).toBe('Restaurant');
    expect(sd.businessJsonLd({ ...base, kind: 'services', section: hoursSection })['@type']).toBe('LocalBusiness');
    expect(sd.businessJsonLd({ ...base, kind: 'events', section: hoursSection })['@type']).toBe('LocalBusiness');
  });

  it('falls back to the Get started answers, and the page wins over them', () => {
    const p = { tagline: 'Candles by hand', phone: '530 555 0199', address: '9 Elm St, Chico, CA 95926', hours: [{ days: 'Sat', time: '10 am - 4 pm' }], logo: '', photos: ['/api/images/a.webp'] };
    const fromProfile = sd.businessJsonLd({ ...base, logo: null, profile: p });
    expect(fromProfile.description).toBe('Candles by hand');
    expect(fromProfile.address).toMatchObject({ streetAddress: '9 Elm St' });
    expect(fromProfile.image).toBe(`${ORIGIN}/api/images/a.webp`);
    const both = sd.businessJsonLd({ ...base, profile: p, section: hoursSection });
    expect(both.address).toMatchObject({ streetAddress: '12 Main St' });
    expect(both.telephone).toBe('(530) 555-0100');
  });

  it('without an address it is an Organization, with no hours or map (search engines treat a local business without one as an error)', () => {
    const b = sd.businessJsonLd({ ...base, section: { ...hoursSection, address: '' } });
    expect(b['@type']).toBe('Organization');
    expect(b).not.toHaveProperty('openingHoursSpecification');
    expect(b).not.toHaveProperty('geo');
    expect(b).not.toHaveProperty('address');
  });

  it('never carries ratings', () => {
    expect(JSON.stringify(sd.businessJsonLd({ ...base, section: hoursSection }))).not.toMatch(/rating/i);
  });

  it('is loaded from the site: the Home page, Get started and the social links, never the legal mailing address', async () => {
    profile({ tagline: 'Hand-made', address: '', instagram: '@corner.shop' });
    const doc = { version: 1, sections: [{ id: 'h', type: 'hours', content: { hours: [{ days: 'Daily', time: '8 am - 6 pm' }], address: '1 Pier Rd, Chico, CA 95928', phone: '', pin: '' }, layout: {} }] };
    const b = (await homeJsonLd(db(), doc, ORIGIN))!;
    expect(b['@type']).toBe('Store'); // the default site's starting kind is a shop
    expect(b.name).toBe(site().name);
    expect(b.description).toBe('Hand-made');
    expect(b.sameAs).toEqual(['https://www.instagram.com/corner.shop']);
    expect(b.openingHoursSpecification).toHaveLength(1);
    expect(JSON.stringify(b)).not.toContain(site().legal.mailingAddress);
  });
});

describe('the legal mailing address stays off the page', () => {
  it('with no address on Home or in Get started, the business has none at all', async () => {
    profile({ tagline: 'Hand-made', address: '' });
    const b = (await homeJsonLd(db(), { version: 1, sections: [] }, ORIGIN))!;
    expect(b['@type']).toBe('Organization');
    expect(b).not.toHaveProperty('address');
    expect(JSON.stringify(b)).not.toContain(site().legal.mailingAddress);
  });
});

describe('pieces and classes', () => {
  const piece = { name: 'Vase', slug: 'vase', short: 'A small vase.', story: '', price: 42, images: ['/api/images/v.webp', 'javascript:alert(1)'], available: true, madeToOrder: false, retired: false, origin: ORIGIN, brand: 'Corner Shop' };

  it('a piece is a Product with its price and whether it can be bought now', () => {
    const p = sd.productJsonLd(piece);
    expect(p).toMatchObject({ '@type': 'Product', name: 'Vase', url: `${ORIGIN}/piece/vase`, image: [`${ORIGIN}/api/images/v.webp`] });
    expect(p.offers).toMatchObject({ price: '42.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock' });
    expect((sd.productJsonLd({ ...piece, madeToOrder: true }).offers as Record<string, string>).availability).toMatch(/MadeToOrder$/);
    expect((sd.productJsonLd({ ...piece, available: false }).offers as Record<string, string>).availability).toMatch(/SoldOut$/);
    expect((sd.productJsonLd({ ...piece, available: false, retired: true }).offers as Record<string, string>).availability).toMatch(/Discontinued$/);
    expect(sd.productJsonLd({ ...piece, price: 0 })).not.toHaveProperty('offers');
    expect(JSON.stringify(p)).not.toMatch(/rating|review/i);
  });

  const cls = {
    name: 'Wheel throwing', slug: 'wheel', kind: 'class' as const, summary: 'Your first bowl.', description: '', image: '/api/images/w.webp', priceCents: 4500, place: '',
    dates: [
      { startsAt: '2027-01-09 18:00:00', endsAt: '2027-01-09 20:00:00', online: false, left: 3 },
      { startsAt: '2027-01-16 18:00:00', endsAt: '2027-01-16 20:00:00', online: true, left: 0 },
    ],
    courseLeft: 0, open: true, origin: ORIGIN, organizer: 'Corner Shop', fallbackAddress: '12 Main St, Chico, CA 95928',
  };

  it('each date of a class is an Event, with seats, place and UTC times', () => {
    const ev = sd.eventsJsonLd(cls);
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ '@type': 'Event', startDate: '2027-01-09T18:00:00.000Z', endDate: '2027-01-09T20:00:00.000Z', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode' });
    expect(ev[0].location).toMatchObject({ '@type': 'Place', address: { addressLocality: 'Chico' } });
    expect(ev[0].offers).toMatchObject({ price: '45.00', availability: 'https://schema.org/InStock' });
    // An online date points at the class page, never at the meeting link.
    expect(ev[1].location).toEqual({ '@type': 'VirtualLocation', url: `${ORIGIN}/classes/wheel` });
    expect(ev[1].offers).toMatchObject({ availability: 'https://schema.org/SoldOut' });
  });

  it('the meeting link never reaches the page, even if it is handed in', () => {
    const withSecret = { ...cls, dates: cls.dates.map((d) => ({ ...d, onlineUrl: 'https://meet.example.com/secret-room' })), onlineUrl: 'https://meet.example.com/secret-room' };
    expect(JSON.stringify(sd.eventsJsonLd(withSecret))).not.toContain('secret-room');
  });

  it('a course is one Event while it can be booked; a closed one has none', () => {
    const course = sd.eventsJsonLd({ ...cls, kind: 'course', courseLeft: 5 });
    expect(course).toHaveLength(1);
    expect(course[0]).toMatchObject({ startDate: '2027-01-09T18:00:00.000Z', endDate: '2027-01-16T20:00:00.000Z' });
    expect(sd.eventsJsonLd({ ...cls, open: false })).toEqual([]);
  });
});

describe('social links', () => {
  it('turns handles into profile addresses on each network', () => {
    expect(social.normalizeSocial('instagram', '@corner.shop')).toBe('https://www.instagram.com/corner.shop');
    expect(social.normalizeSocial('facebook', 'facebook.com/CornerShop')).toBe('https://facebook.com/CornerShop');
    expect(social.normalizeSocial('tiktok', '@corner')).toBe('https://www.tiktok.com/@corner');
    expect(social.normalizeSocial('youtube', '@cornershop')).toBe('https://www.youtube.com/@cornershop');
    expect(social.normalizeSocial('bluesky', '@Corner.bsky.social')).toBe('https://bsky.app/profile/corner.bsky.social');
    expect(social.normalizeSocial('mastodon', '@corner@mastodon.social')).toBe('https://mastodon.social/@corner');
    expect(social.normalizeSocial('mastodon', 'https://fosstodon.org/@corner/')).toBe('https://fosstodon.org/@corner');
    expect(social.normalizeSocial('instagram', 'https://www.instagram.com/corner/')).toBe('https://www.instagram.com/corner');
    expect(social.normalizeSocial('instagram', '  ')).toBe('');
  });

  it('refuses anything that is not that network’s https address', () => {
    for (const [n, v] of [
      ['instagram', 'javascript:alert(1)'],
      ['instagram', 'http://www.instagram.com/corner'],
      ['instagram', 'https://evil.example/corner'],
      ['instagram', 'https://user:pw@www.instagram.com/corner'],
      ['instagram', 'https://www.instagram.com:8443/corner'],
      ['instagram', 'data:text/html,hi'],
      ['facebook', 'https://facebook.com.evil.example/x'],
      ['mastodon', 'https://mastodon.social/about'],
      ['bluesky', 'not a handle'],
      ['youtube', '<script>'],
    ] as const) {
      expect(social.normalizeSocial(n, v), `${n} ${v}`).toBeNull();
    }
    const v = social.validateSocialLinks({ instagram: 'https://evil.example/x' });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toMatch(/^Instagram: .* is not an Instagram address/);
  });

  it('uses the Get started answers until the owner saves; a save with empty boxes clears them', async () => {
    profile({ instagram: 'corner.shop', facebook: 'https://evil.example/x' });
    expect(await social.getSocialLinks(db())).toEqual({ links: { instagram: 'https://www.instagram.com/corner.shop' }, saved: false });
    await social.saveSocialLinks(db(), {});
    expect(await social.getSocialLinks(db())).toEqual({ links: {}, saved: true });
  });

  it('a bad saved row never reaches a page', async () => {
    sqlite.prepare("INSERT INTO site_menus (key, data) VALUES ('social', ?)").run(JSON.stringify({ links: { instagram: 'javascript:alert(1)' } }));
    expect((await social.getSocialLinks(db())).links).toEqual({});
    expect(social.socialList({ instagram: 'javascript:alert(1)', youtube: 'https://www.youtube.com/@x' })).toEqual([{ network: 'youtube', label: 'YouTube', url: 'https://www.youtube.com/@x' }]);
  });

  it('Settings saves through the admin route, which checks every box', async () => {
    const bad = await socialRoute.PUT(req('PUT', '/api/admin/social-links', { tiktok: 'https://tiktok.evil/x' }));
    expect(bad.status).toBe(400);
    const res = await socialRoute.PUT(req('PUT', '/api/admin/social-links', { instagram: '@corner', bluesky: 'corner.bsky.social', unknown: 'x' }));
    expect(res.status).toBe(200);
    const got = (await (await socialRoute.GET()).json()) as { data: { links: Record<string, string>; saved: boolean } };
    expect(got.data).toEqual({ links: { instagram: 'https://www.instagram.com/corner', bluesky: 'https://bsky.app/profile/corner.bsky.social' }, saved: true });
    // The menus are untouched by the extra row.
    const { getSiteMenus, resetMenusCache } = await import('@/lib/site-menus');
    resetMenusCache();
    expect((await getSiteMenus(db())).header.length).toBeGreaterThan(0);
  });

  it('the footer shows them as named icon links that open in a new tab, and nothing when there are none', () => {
    const html = renderToStaticMarkup(<Footer social={social.socialList({ instagram: 'https://www.instagram.com/corner', bluesky: 'https://bsky.app/profile/c.bsky.social' })} />);
    expect(html).toContain('href="https://www.instagram.com/corner"');
    expect(html).toContain('aria-label="Instagram (opens in a new tab)"');
    expect(html).toContain('aria-label="Bluesky (opens in a new tab)"');
    expect(html).toContain('rel="me noopener noreferrer"');
    expect(renderToStaticMarkup(<Footer />)).not.toContain('opens in a new tab');
  });
});

describe('Checks on the Home page', () => {
  const page = (...sections: ReturnType<typeof newSection>[]) => ({ version: 1, sections });
  const hours = (h: { days: string; time: string }[], address: string) => {
    const s = newSection(SECTION_DEFS.hours);
    s.content.hours = h;
    s.content.address = address;
    return s;
  };
  const ids = (doc: ReturnType<typeof page>, profile: { hours: { days: string; time: string }[]; address: string } | null) =>
    pageChecks(doc, undefined, { profile }).filter((c) => c.id.startsWith('business')).map((c) => `${c.level}:${c.id}`);

  it('tips when search engines would get no hours or no address', () => {
    expect(ids(page(), null)).toEqual(['tip:business']);
    expect(pageChecks(page(), undefined, { profile: null })[0].text).toMatch(/opening hours or address/);
    expect(pageChecks(page(hours([{ days: 'Mon', time: '9 am - 5 pm' }], '')), undefined, { profile: null }).at(-1)!.text).toMatch(/address yet/);
    expect(pageChecks(page(hours([], '1 Main St')), undefined, { profile: null }).at(-1)!.text).toMatch(/opening hours yet/);
  });

  it('is quiet once the page or Get started has both, and tips when the hours can’t be read', () => {
    expect(ids(page(hours([{ days: 'Mon', time: '9 am - 5 pm' }], '1 Main St')), null)).toEqual([]);
    expect(ids(page(), { hours: [{ days: 'Daily', time: '8 am - 6 pm' }], address: '1 Main St' })).toEqual([]);
    expect(ids(page(hours([{ days: 'Mon', time: '9-5' }], '1 Main St')), null)).toEqual(['tip:business-hours']);
  });

  it('only on the Home page: other pages and the sandbox pass no business', () => {
    expect(pageChecks(page()).some((c) => c.id.startsWith('business'))).toBe(false);
  });
});

describe('the Links page starter', () => {
  it('is offered, and publishes as it is with or without a social account', () => {
    expect(STARTERS.map((s) => s.key)).toContain('links');
    for (const ctx of [undefined, { shop: null, book: { label: 'Book a class', href: '/classes' }, social: 'https://www.instagram.com/corner' }]) {
      const d = starterDoc('Links', 'links', ctx);
      const r = validateDoc(d, SECTION_DEFS, { strict: true });
      expect(r.ok ? true : r.error).toBe(true);
      expect(d.sections.map((s) => s.type)).toEqual(['text', 'linkList', 'newsletter']);
    }
    const labels = (ctx?: Parameters<typeof starterDoc>[2]) => (starterDoc('Links', 'links', ctx).sections[1].content.items as { link: { label: string; href: string } }[]).map((i) => `${i.link.label} ${i.link.href}`);
    expect(labels()).toEqual(['Shop /', 'Get in touch /custom#form', 'Join the email list #newsletter']);
    expect(labels({ shop: null, book: { label: 'Book a class', href: '/classes' }, social: 'https://www.instagram.com/corner' })).toEqual([
      'Book a class /classes',
      'Join the email list #newsletter',
      'See our latest posts https://www.instagram.com/corner',
    ]);
  });

  it('the email list button jumps to the sign-up below it, and the buttons are real links', () => {
    const d = starterDoc('Links', 'links');
    const html = renderToStaticMarkup(<PageView doc={d} shop={{} as never} title="Links" />);
    expect(html).toContain('id="newsletter"');
    expect(html).toContain('href="#newsletter"');
    expect(html).toContain('href="/custom#form"');
  });

  it('a new Links page made in the admin points at the site’s own shop and social account', async () => {
    await social.saveSocialLinks(db(), { tiktok: 'https://www.tiktok.com/@corner' });
    const res = await pagesRoute.POST(req('POST', '/api/admin/pages', { title: 'Links', starter: 'links' }));
    const { key } = ((await res.json()) as { data: { key: string } }).data;
    const draft = (await store.getPageState(db(), key)).draft!;
    const items = draft.sections[1].content.items as unknown as { link: { href: string } }[];
    expect(items.map((i) => i.link.href)).toEqual(['/#menu', '/custom#form', '#newsletter', 'https://www.tiktok.com/@corner']);
  });
});
