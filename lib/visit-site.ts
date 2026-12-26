// Reads this site's address, phone and hours for components/VisitUs.tsx: what the published Home page says in its
// "Hours and location" section, else the saved answers (site_profile: Get started and Admin → Pages → Site facts), the
// same order search engines get (lib/structured-data.ts), so the footer never disagrees with Home. The address question tells owners to leave it empty if customers never come to them, and the
// same answers already go to search engines (lib/structured-data-site.ts). Server only.
import { cache } from 'react';
import { siteTimeZone } from './site';
import { getSiteCss } from './site-theme';
import { getPageDoc } from './site-pages';
import { hoursSectionOf } from './structured-data';
import { profileFacts } from './structured-data-site';
import { openStatus, type VisitInfo } from './visit';

/** Null when there is nothing to show, and on a site with its own CSS: its pages are laid out word for word, so nothing
 *  is added to them (lib/custom-css.ts). Read once per request; a failed read shows nothing. */
export const visitInfo = cache(async function visitInfo(db: D1Database): Promise<VisitInfo | null> {
  if (await getSiteCss(db).catch(() => '')) return null;
  const [p, home] = await Promise.all([
    profileFacts(db).catch(() => null),
    getPageDoc(db, 'home').then((doc) => hoursSectionOf(doc)).catch(() => null),
  ]);
  const address = home?.address || p?.address || '';
  const phone = home?.phone || p?.phone || '';
  const hours = (home?.hours.length ? home.hours : (p?.hours ?? [])).filter((h) => h.days && h.time);
  if (!address && !phone && !hours.length) return null;
  return { address, phone, hours, status: openStatus(hours, new Date(), siteTimeZone()) };
});
