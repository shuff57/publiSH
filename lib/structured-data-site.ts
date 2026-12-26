// Loads what the structured data needs (lib/structured-data.ts) from this site's database: the Get started
// answers, the policy kind (which business type it is) and the social links. Server only.
import type { PageDoc } from './builder/types';
import { IMAGE_URL } from './catalog-validate';
import { parsePin } from './map';
import { firstPhoto } from './page-meta-photo';
import { getSitePolicy } from './privacy-policy';
import { site } from './site';
import { getProfile } from './site-profile';
import { getSocialLinks, socialList } from './social-links';
import { businessJsonLd, hoursSectionOf, type ProfileFacts } from './structured-data';

const ownImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');

export async function profileFacts(db: D1Database): Promise<ProfileFacts | null> {
  const { profile: p, updatedAt } = await getProfile(db, ownImage);
  if (!updatedAt) return null;
  return { tagline: p.tagline, phone: p.phone, address: p.address, hours: p.hours, logo: p.logo, photos: p.photos, area: p.area };
}

/** The business, for the Home page. Never on publiSH's own site. */
export async function homeJsonLd(db: D1Database, doc: PageDoc, origin: string) {
  const s = site();
  if (s.showcase) return null;
  const [profile, policy, social] = await Promise.all([
    profileFacts(db).catch(() => null),
    getSitePolicy(db),
    getSocialLinks(db),
  ]);
  return businessJsonLd({
    name: s.name,
    description: s.description,
    origin,
    kind: policy.kind,
    logo: s.logo?.src ?? null,
    image: firstPhoto(doc) || null,
    sameAs: socialList(social.links).map((l) => l.url),
    section: hoursSectionOf(doc, parsePin),
    profile,
  });
}

/** The address a class without a place of its own is held at: the Home page's, else the Get started answer. */
export async function businessAddress(db: D1Database, homeDoc: PageDoc | null): Promise<string> {
  const fromHome = hoursSectionOf(homeDoc)?.address;
  if (fromHome) return fromHome;
  return (await profileFacts(db).catch(() => null))?.address ?? '';
}
