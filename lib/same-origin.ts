// Same-origin guard for state-changing JSON routes. Accepts our own site, the configured
// alternate public URL (NEXT_PUBLIC_CUSTOM_SUBDOMAIN_URL) and localhost. A request without an Origin header is accepted only when the
// browser says it is same-origin (Sec-Fetch-Site), so non-browser callers are still refused.
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('sec-fetch-site') === 'same-origin';
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? '';
  const customHost = process.env.NEXT_PUBLIC_CUSTOM_SUBDOMAIN_URL ?? '';
  try {
    const o = new URL(origin);
    if (baseUrl && o.origin === new URL(baseUrl).origin) return true;
    if (customHost && o.origin === new URL(customHost).origin) return true;
    if (o.hostname === 'localhost' || o.hostname.endsWith('.localhost')) return true;
  } catch {
    return false;
  }
  return false;
}
