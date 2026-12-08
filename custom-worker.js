// Worker entry: the OpenNext worker plus a daily scheduled() handler for the retention purge.
// Built output .open-next/worker.js must exist (opennextjs-cloudflare build) before deploy.
import handler from './.open-next/worker.js';
import { purgeExpiredData } from './lib/retention.ts';
import { listPolicy } from './lib/newsletter-policy.ts';
import { sendOwnerDigest } from './lib/owner-digest.ts';
import { sendReviewRequests } from './lib/review-requests.ts';
import { withHomeCache } from './lib/edge-cache.ts';
import { gateResponse } from './lib/shop-gate.ts';
import { assetWithRange } from './lib/asset-range.ts';
import { publishDueSchedules } from './lib/builder/store.ts';
import { setSiteKey, site } from './lib/site.ts';
import { showcaseGate, withOwnerAdminHeaders, withShowcaseAnalytics } from './lib/showcase.ts';

export * from './.open-next/worker.js';

/** Staging copies (workers.dev previews, sometimes sent to a client) stay out of search engines. */
function noindex(res) {
  const tagged = new Response(res.body, res);
  tagged.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return tagged;
}

const worker = {
  // Go Live switch first (lib/shop-gate.ts): while the shop is offline, shop pages redirect to /offline
  // for everyone but signed-in admins. Then the anonymous home page is served from the edge cache for up
  // to a minute (see lib/edge-cache.ts).
  async fetch(request, env, ctx) {
    // Which site this Worker is (lib/sites.ts): its name, emails and legal details.
    setSiteKey(env.SITE);
    // An address the site used to have (lib/sites.ts previousHosts): the same page on its current one.
    const host = new URL(request.url).host;
    if (site().previousHosts?.includes(host)) {
      const to = new URL(request.url);
      to.host = new URL(site().legal.siteUrl).host;
      return Response.redirect(to.href, 301);
    }
    // publiSH's own icons (its brand kit, public/templates/publish) in place of the platform's default
    // ones, which are 4U3D's (app/icon.svg, app/favicon.ico): on publiSH's site, and on an open preview,
    // which is publiSH showing a client their site before it has an icon of its own.
    if (site().showcase || env.PREVIEW === 'open') {
      const icon = /^\/(icon\.svg|favicon\.ico)$/.exec(new URL(request.url).pathname);
      if (icon) return env.ASSETS.fetch(new URL(`/templates/publish/${icon[1]}`, request.url));
    }
    // publiSH's template demos (lib/showcase.ts): only /demo pages and their files, no shop gate, no
    // database, no edge cache.
    if (site().showcase) {
      const res = showcaseGate(request) ?? withOwnerAdminHeaders(request, withShowcaseAnalytics(await handler.fetch(request, env, ctx)), env);
      return env.SHOP_ENV === 'staging' ? noindex(res) : res;
    }
    // What's new videos, with byte ranges for iPhone Safari (lib/asset-range.ts).
    const asset = await assetWithRange(request, env.ASSETS);
    if (asset) return asset;
    const sessionRole = async () => {
      const res = await handler.fetch(
        new Request(new URL('/api/auth/session', request.url), { headers: { cookie: request.headers.get('cookie') ?? '' } }),
        env,
        ctx
      );
      const session = res.ok ? await res.json() : null;
      return session?.user?.role ?? null;
    };
    // An open preview (wrangler var PREVIEW = "open", lib/preview.ts) is for showing a client before launch:
    // no gate, but the Go Live switch itself stays off.
    const gated = env.PREVIEW === 'open' ? null : await gateResponse(request, env.DB, sessionRole);
    const res = gated ?? (await withHomeCache(request, ctx, () => handler.fetch(request, env, ctx)));
    return env.SHOP_ENV === 'staging' ? noindex(res) : res;
  },
  async scheduled(_event, env, ctx) {
    setSiteKey(env.SITE);
    // publiSH's Worker keeps only the sandbox's Ask AI counters (lib/rate-limit.ts): drop old ones.
    if (site().showcase) {
      const cutoff = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
      ctx.waitUntil(env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(cutoff).run().catch((err) => console.error('[showcase] purge failed', err)));
      return;
    }
    // Page builder: scheduled pages whose time has passed (normally published by the first visitor).
    ctx.waitUntil(
      publishDueSchedules(env.DB).then(
        (n) => n && console.log('[pages] published scheduled', n),
        (err) => console.error('[pages] scheduled publish failed', err)
      )
    );
    ctx.waitUntil(
      purgeExpiredData(env.DB)
        .then(
          (r) => console.log('[retention] purged', JSON.stringify(r)),
          (err) => console.error('[retention] purge failed', err)
        )
        // Scheduled pages and the purge can add or empty the email list: the privacy policy follows
        // (lib/newsletter-policy.ts).
        .then(() => listPolicy(env.DB))
    );
    // Guest Book: one review request per order, 7 days after delivery (lib/review-requests.ts).
    ctx.waitUntil(
      sendReviewRequests(env.DB, env).then(
        (r) => console.log('[review-requests]', JSON.stringify(r)),
        (err) => console.error('[review-requests] failed', err)
      )
    );
    // Owner digest: delay notices, timeframe emails, data requests and group refunds that are due.
    ctx.waitUntil(
      sendOwnerDigest(env.DB, env).then(
        (r) => console.log('[digest]', JSON.stringify(r)),
        (err) => console.error('[digest] failed', err)
      )
    );
  },
};

export default worker;
