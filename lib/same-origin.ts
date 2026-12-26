import { siteDomainOriginUrl, siteDomainUrl } from './site-domain';

// Same-origin guard for state-changing JSON routes open to visitors (a newsletter sign-up, a booking, checkout): writes
// that ride on a signed-in session use isSessionOrigin below instead. Accepts our own site, the configured
// alternate public URL (NEXT_PUBLIC_CUSTOM_SUBDOMAIN_URL), the sign-in address (AUTH_URL: a client site at its own domain
// keeps its admin on its lefthanddev address, lib/site-domain.ts), that domain itself (read from the Worker's memory, never
// a build-time value) and localhost. A request without an Origin header is accepted only when the
// browser says it is same-origin (Sec-Fetch-Site), so non-browser callers are still refused.
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('sec-fetch-site') === 'same-origin';
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? '';
  const customHost = process.env.NEXT_PUBLIC_CUSTOM_SUBDOMAIN_URL ?? '';
  const authUrl = process.env.AUTH_URL ?? '';
  try {
    const o = new URL(origin);
    if (baseUrl && o.origin === new URL(baseUrl).origin) return true;
    if (customHost && o.origin === new URL(customHost).origin) return true;
    if (authUrl && o.origin === new URL(authUrl).origin) return true;
    const domain = siteDomainOriginUrl();
    if (domain && o.origin === domain) return true;
    if (o.hostname === 'localhost' || o.hostname.endsWith('.localhost')) return true;
  } catch {
    return false;
  }
  return false;
}

/**
 * For a write that rides on a signed-in session (the admin, the owner, a customer's account): only from the address
 * sign-in lives at (AUTH_URL), or localhost outside production. Never the site's public domain: a domain on publiSH's own zone
 * (lefthanddev.com, lib/site-domain.ts withPublicDomain) is the same site as that address, so the session cookie rides
 * along on a request from any page there, and the Origin is the one thing that tells them apart (#76 review).
 * Without an Origin, only what the browser itself calls same-origin.
 */
export function isSessionOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('sec-fetch-site') === 'same-origin';
  try {
    const o = new URL(origin);
    // A local run only: a production Worker never takes localhost as the sign-in address.
    if (process.env.NODE_ENV !== 'production' && (o.hostname === 'localhost' || o.hostname.endsWith('.localhost'))) return true;
    const authUrl = process.env.AUTH_URL ?? '';
    if (authUrl) return o.origin === new URL(authUrl).origin;
    // No AUTH_URL (the showcase, a bare local run): the site's own address, and only while no domain is in use.
    const base = process.env.NEXT_PUBLIC_SITE_URL ?? '';
    return !siteDomainUrl() && !!base && o.origin === new URL(base).origin;
  } catch {
    return false;
  }
}
