import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';
import { ownerEnv } from '@/lib/publish-owner';
import { site } from '@/lib/site';
import { CLOUDFLARE_BROKER_ORIGIN, domainOAuthConfig } from '@/lib/shop-domain-cloudflare-oauth';

export const headers = { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };
export const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export const page = (title: string, head: string, body: string, status = 200, more: Record<string, string> = {}) => new Response(
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}<title>${title}</title></head><body style="font-family:system-ui,sans-serif;padding:24px">${body}</body></html>`,
  { status, headers: { ...headers, 'content-type': 'text/html; charset=utf-8', ...more } });

/** `back` is the shop's Domain page, when we know which shop this was. */
export const expired = (back?: string) => page('Start again', '',
  '<p>This Cloudflare sign-in could not continue. Return to your shop’s Domain page to start a new one or follow the manual steps.</p>' +
  (back ? `<p><a href="${attribute(back)}">Back to your Domain page</a></p>` : ''), 400);

export function liveCloudflareBroker(url: URL) {
  if (url.origin !== CLOUDFLARE_BROKER_ORIGIN || !site().showcase || siteContactScope(publishLoginEnv()).active) return null;
  const env = ownerEnv();
  return env.SHOP_ENV === 'staging' ? null : domainOAuthConfig(env);
}
