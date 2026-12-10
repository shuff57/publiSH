// Is this one of Google's own review addresses? (lib/review-links.ts uses it.) No imports, so the Get started
// form can check the box as it is typed.

/** Google's own addresses for a review link: the profile's short link, the review form, or a maps link. */
const GOOGLE_HOSTS = ['g.page', 'search.google.com', 'maps.app.goo.gl', 'www.google.com', 'google.com', 'maps.google.com'];
const MAX = 300;

/** A Google review address as stored, '' for an empty box, null when it isn't one of Google's (https only). */
export function normalizeGoogleReview(input: unknown): string | null {
  const v = typeof input === 'string' ? input.trim() : '';
  if (!v) return '';
  if (v.length > MAX) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!GOOGLE_HOSTS.includes(host) || u.pathname.length < 2) return null;
  // On google.com only the maps and review paths, not any Google page.
  if ((host === 'www.google.com' || host === 'google.com') && !/^\/(maps|search)\b/.test(u.pathname)) return null;
  return u.toString();
}
