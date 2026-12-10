// Worker entry: the OpenNext worker plus a daily scheduled() handler for the retention purge.
// Built output .open-next/worker.js must exist (opennextjs-cloudflare build) before deploy.
import handler from './.open-next/worker.js';
import { purgeExpiredData } from './lib/retention.ts';
import { listPolicy } from './lib/newsletter-policy.ts';
import { classesPolicy } from './lib/classes-policy.ts';
import { sendClassReminders } from './lib/class-reminders.ts';
import { sendOwnerDigest } from './lib/owner-digest.ts';
import { sendReviewRequests } from './lib/review-requests.ts';
import { sendClassReviewRequests } from './lib/review-links.ts';
import { withHomeCache } from './lib/edge-cache.ts';
import { gateResponse } from './lib/shop-gate.ts';
import { assetWithRange } from './lib/asset-range.ts';
import { publishDueSchedules } from './lib/builder/store.ts';
import { setSiteKey, site } from './lib/site.ts';
import { endedResponse, trialState } from './lib/trial-state.ts';
import { pauseKind } from './lib/site-pause.ts';
import { currentStage, stageVars, takesStageFromPublish } from './lib/site-stage.ts';
import { routeHost, setSiteDomain } from './lib/site-domain.ts';
import { runLapseCheck } from './lib/billing-lapse.ts';
import { purgeViews, recordSource, recordView, viewPath, visitSource } from './lib/page-views.ts';
import { showcaseGate, withJoinHeaders, withOwnerAdminHeaders, withShowcaseAnalytics } from './lib/showcase.ts';
import { purgeJoinData } from './lib/join-purge.ts';
import { sendMonthlyReports } from './lib/monthly-report-send.ts';
import { cfConfig, readDomains, refreshDomains } from './lib/custom-domains.ts';

export * from './.open-next/worker.js';

/** Staging copies (workers.dev previews, sometimes sent to a client) stay out of search engines, except a free trial (TRIAL = "live"). */
const hiddenFromSearch = (env) => env.SHOP_ENV === 'staging' && !(env.PREVIEW === 'open' && env.TRIAL === 'live');
function noindex(res) {
  const tagged = new Response(res.body, res);
  tagged.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return tagged;
}

/**
 * A client site's own domain (lib/site-domain.ts) as this request's address: LEGAL.siteUrl (through setSiteDomain),
 * NEXT_PUBLIC_SITE_URL (canonical, share pictures, robots, sitemap) and the public links in emails. Set on every
 * request from the Worker's own vars, so a removed domain puts the lefthanddev address back at once.
 */
function addressVars(env, domain) {
  setSiteDomain(domain);
  return { NEXT_PUBLIC_SITE_URL: domain ? `https://${domain}` : env.NEXT_PUBLIC_SITE_URL ?? '' };
}

const worker = {
  // Go Live switch first (lib/shop-gate.ts): while the shop is offline, shop pages redirect to /offline
  // for everyone but signed-in admins. Then the anonymous home page is served from the edge cache for up
  // to a minute (see lib/edge-cache.ts).
  async fetch(request, env, ctx) {
    // Which site this Worker is (lib/sites.ts, or the SITE_CONFIG var for a site made without a build).
    setSiteKey(env.SITE, env.SITE_CONFIG);
    // An address the site used to have (lib/sites.ts previousHosts): the same page on its current one.
    const host = new URL(request.url).host;
    if (site().previousHosts?.includes(host)) {
      const to = new URL(request.url);
      to.host = new URL(site().legal.siteUrl).host;
      return Response.redirect(to.href, 301);
    }
    // A client site whose stage (preview, trial or live) is chosen on publiSH's owner board (lib/site-stage.ts):
    // its stage sets PREVIEW, TRIAL, SHOP_ENV and BILLING for this request and everything after it reads them.
    // The same answer from publiSH also says whether it is paused (used below).
    // The domain is set only once publiSH's answer is in (below), never reset before it: requests run side by side in one
    // Worker, and another request's page must not read the lefthanddev address while this one waits.
    let staged = null;
    if (takesStageFromPublish(env) && !site().showcase) {
      staged = await currentStage(env);
      // Which host may do what: the lefthanddev address, the client's own domain, or neither (lib/site-domain.ts).
      const routed = routeHost(request, new URL(site().legal.siteUrl).host, staged.domain);
      if (routed) return routed;
      const vars = { ...(staged.stage ? stageVars(staged.stage) : {}), ...addressVars(env, staged.domain.domain) };
      Object.assign(process.env, vars);
      env = { ...env, ...vars };
    }
    // publiSH's own icons (its brand kit, public/templates/publish) in place of the platform's default
    // ones, which are 4U3D's (app/icon.svg, app/favicon.ico): on publiSH's site, and on an open preview,
    // which is publiSH showing a client their site before it has an icon of its own.
    if (site().showcase || env.PREVIEW === 'open' || takesStageFromPublish(env)) {
      const icon = /^\/(icon\.svg|favicon\.ico)$/.exec(new URL(request.url).pathname);
      if (icon) return env.ASSETS.fetch(new URL(`/templates/publish/${icon[1]}`, request.url));
    }
    // publiSH's template demos (lib/showcase.ts): only /demo pages and their files, no shop gate, no
    // database, no edge cache.
    if (site().showcase) {
      const res = showcaseGate(request) ?? withJoinHeaders(request, withOwnerAdminHeaders(request, withShowcaseAnalytics(await handler.fetch(request, env, ctx), new URL(request.url).pathname), env));
      return hiddenFromSearch(env) ? noindex(res) : res;
    }
    // A site the owner has paused or taken down shows a plain notice instead of its public pages
    // (lib/trial-state.ts). Which requests ask, and which always pass (the health check, and for a paying
    // customer the admin, webhooks and order links), is lib/site-pause.ts. If publiSH can't be asked, or
    // answers anything odd, the site stays up.
    const pause = pauseKind(env, new URL(request.url).pathname);
    if (pause) {
      const state = staged ? staged.status.state : await trialState(env, env.SITE);
      if (state !== 'open') return endedResponse(state, site().name, pause);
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
    // A staged site's home page differs by stage (banner, search tags), so each stage has its own cached copy.
    const res = gated ?? (await withHomeCache(request, ctx, () => handler.fetch(request, env, ctx), undefined, staged?.stage ?? ''));
    // Every site counts page loads and where they came from (lib/page-views.ts): numbers per day, page and
    // source, after the answer is sent. No cookie is set and nothing about the visitor is kept.
    const path = viewPath(request, res);
    if (path) {
      const src = visitSource(request);
      ctx.waitUntil(
        Promise.all([recordView(env.DB, path), src ? recordSource(env.DB, src) : null]).catch((err) => console.error('[views] not counted', err?.name ?? 'error'))
      );
    }
    return hiddenFromSearch(env) ? noindex(res) : res;
  },
  async scheduled(_event, env, ctx) {
    setSiteKey(env.SITE, env.SITE_CONFIG);
    // Emails sent from here (reminders, review requests) link to the site's own domain once one is in use.
    if (takesStageFromPublish(env) && !site().showcase) {
      const vars = addressVars(env, (await currentStage(env)).domain.domain);
      Object.assign(process.env, vars);
      env = { ...env, ...vars };
    }
    // publiSH's Worker keeps only the sandbox's Ask AI counters (lib/rate-limit.ts): drop old ones.
    if (site().showcase) {
      const cutoff = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
      ctx.waitUntil(env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(cutoff).run().catch((err) => console.error('[showcase] purge failed', err)));
      // The invite-only intake keeps a request 90 days (lib/join-purge.ts; the privacy page says so).
      ctx.waitUntil(purgeJoinData(env.DB).catch((err) => console.error('[showcase] join purge failed', err)));
      // The owner's ledger: a customer whose payment failed is paused after the grace, taken down after the hold (lib/billing-lapse.ts).
      ctx.waitUntil(runLapseCheck(env.DB).catch((err) => console.error('[lapse] failed', err?.name ?? 'error')));
      // Client sites' own domains: each verified one is asked about again once a day, so one whose records stopped working
      // goes back to Pending and its site to its lefthanddev address (lib/custom-domains.ts). Quiet without the token.
      ctx.waitUntil(
        readDomains(env.DB)
          .then((d) => refreshDomains(env.DB, cfConfig(env), d, fetch, new Date(), 50))
          .catch((err) => console.error('[domains] daily check failed', err?.name ?? 'error'))
      );
      // The monthly report to each marketing client, on the 1st (lib/monthly-report-send.ts).
      ctx.waitUntil(
        sendMonthlyReports(env.DB, env).then(
          (r) => console.log('[monthly-report]', JSON.stringify(r)),
          (err) => console.error('[monthly-report] failed', err?.name ?? 'error')
        )
      );
      return;
    }
    // Page builder: scheduled pages whose time has passed (normally published by the first visitor).
    ctx.waitUntil(
      publishDueSchedules(env.DB).then(
        (n) => n && console.log('[pages] published scheduled', n),
        (err) => console.error('[pages] scheduled publish failed', err)
      )
    );
    // Visit counts are kept 90 days (lib/page-views.ts).
    ctx.waitUntil(purgeViews(env.DB).catch((err) => console.error('[views] purge failed', err?.name ?? 'error')));
    ctx.waitUntil(
      purgeExpiredData(env.DB)
        .then(
          (r) => console.log('[retention] purged', JSON.stringify(r)),
          (err) => console.error('[retention] purge failed', err)
        )
        // Scheduled pages and the purge can add or empty the email list: the privacy policy follows
        // (lib/newsletter-policy.ts).
        .then(() => listPolicy(env.DB))
        .then(() => classesPolicy(env.DB, !!site().classes))
    );
    // Classes: a reminder the day before each booked date (lib/class-reminders.ts).
    ctx.waitUntil(
      sendClassReminders(env.DB, env).then(
        (r) => console.log('[class-reminders]', JSON.stringify(r)),
        (err) => console.error('[class-reminders] failed', err)
      )
    );
    // Guest Book: one review request per order, 7 days after delivery (lib/review-requests.ts).
    ctx.waitUntil(
      sendReviewRequests(env.DB, env).then(
        (r) => console.log('[review-requests]', JSON.stringify(r)),
        (err) => console.error('[review-requests] failed', err)
      )
    );
    // Classes: one email the day after, with the site's Google review link, the same for everyone (lib/review-links.ts).
    ctx.waitUntil(
      sendClassReviewRequests(env.DB, env).then(
        (r) => console.log('[class-review-requests]', JSON.stringify(r)),
        (err) => console.error('[class-review-requests] failed', err)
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
