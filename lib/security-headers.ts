// Security headers sent on every response (wired in next.config.ts headers()).
//
// CSP notes: Next.js and the theme bootstrap in app/layout.tsx use inline scripts, so
// script-src needs 'unsafe-inline' (a nonce would force every page to render dynamically).
// Stripe Elements needs js.stripe.com (script + frame), api.stripe.com (XHR) and
// hooks.stripe.com (3-D Secure frame). Google sign-in is a top-level redirect, so it only
// appears in form-action as a precaution (Chrome applies form-action to redirects that
// follow a form post); the NextAuth client starts it with fetch + window.location, which
// form-action does not govern. NOT verified live: no Google round trip has been run under
// this CSP. Images: our own origin (legacy /api/images), the R2 custom domain
// images.example.com, the Big Cartel CDN and R2. Fonts are self-hosted.

import { MAP_HOSTS, GEOCODER } from './map';
import { VIDEO_FRAME_HOSTS } from './video';

const IMG_HOSTS = [
  'https://assets.bigcartel.com',
  'https://*.r2.cloudflarestorage.com',
];

/**
 * `frameable`: the page builder's preview (/builder/*), which the editor shows in a same-site iframe. (The /maker
 * page's "Made together" photos come from publiSH, added at run time by lib/maker-csp.ts.)
 */
export function buildCsp(dev: boolean, frameable = false): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", "'unsafe-inline'", 'https://contact.lefthanddev.com', 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://maps.googleapis.com', ...(dev ? ["'unsafe-eval'", 'http://localhost:*'] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', ...IMG_HOSTS, 'https://*.stripe.com'],
    'font-src': ["'self'", 'data:'],
    'connect-src': [
      "'self'",
      'https://api.stripe.com',
      'https://m.stripe.network',
      'https://r.stripe.com',
      'https://maps.googleapis.com',
      // Shared contact form (components/ContactEmbed.tsx).
      'https://contact.lefthanddev.com',
      // The Map section (lib/map.ts): map pictures once a visitor presses Show map; place search in the editor.
      ...MAP_HOSTS,
      GEOCODER,
      ...(dev ? ['ws:', 'wss:', 'http://localhost:*'] : []),
    ],
    // 'self': the page editor (Admin → Pages) frames its own preview. The Video section's players
    // (lib/video.ts), loaded only when a visitor presses play.
    'frame-src': ["'self'", 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com', 'https://m.stripe.network', ...VIDEO_FRAME_HOSTS],
    // The map draws in a worker it starts from a blob.
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    // LeftHandDev sign-in (lib/auth/lefthanddev.ts) is a top-level redirect too; listed for the same reason.
    // publiSH: a shop's Domain page posts there to start "Connect with Cloudflare" (lib/shop-domain-cloudflare-oauth.ts).
    // On every page, since a move inside the admin keeps the policy of the page it started on.
    'form-action': ["'self'", 'https://accounts.google.com', 'https://login.lefthanddev.com', 'https://publish.lefthanddev.com'],
    'frame-ancestors': [frameable ? "'self'" : "'none'"],
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (!dev) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}

export function securityHeaders(dev: boolean, frameable = false): { key: string; value: string }[] {
  return [
    { key: 'Content-Security-Policy', value: buildCsp(dev, frameable) },
    { key: 'X-Frame-Options', value: frameable ? 'SAMEORIGIN' : 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ];
}

/** A review photo's policy (next.config.ts, app/api/review-photos/[id]): nothing runs and nothing loads. */
export const REVIEW_PHOTO_CSP = "default-src 'none'; sandbox";
