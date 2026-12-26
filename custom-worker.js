// Worker entry: the OpenNext worker plus a daily scheduled() handler for the retention purge.
// Built output .open-next/worker.js must exist (opennextjs-cloudflare build) before deploy.
import handler from './.open-next/worker.js';
import { purgeExpiredData } from './lib/retention.ts';
import { listPolicy } from './lib/newsletter-policy.ts';
import { classesPolicy } from './lib/classes-policy.ts';
import { sendClassReminders } from './lib/class-reminders.ts';
import { classPassesDaily } from './lib/class-passes.ts';
import { chargeEndedPassBookings } from './lib/class-pass-booking.ts';
import { cancelPaymentIntent as cancelPassPayment, lookupPaymentIntent as lookupPassPayment, stripeAccount as passStripeAccount } from './lib/stripe.ts';
import { sendOwnerDigest } from './lib/owner-digest.ts';
import { sendReviewRequests } from './lib/review-requests.ts';
import { sendClassReviewRequests } from './lib/review-links.ts';
import { withHomeCache } from './lib/edge-cache.ts';
import { buildCsp } from './lib/security-headers.ts';
import { gateResponse } from './lib/shop-gate.ts';
import { contactPathOf } from './lib/contact-path.ts';
import { assetWithRange } from './lib/asset-range.ts';
import { publishDueSchedules } from './lib/builder/store.ts';
import { sendRestockAlertsDaily } from './lib/stock-notifications.ts';
import { isDropStore } from './lib/storefront.ts';
import { neverRedirected, resolveRedirect } from './lib/redirects.ts';
import { setSiteKey, site, sellsOrSold } from './lib/site.ts';
import { endedResponse, trialState } from './lib/trial-state.ts';
import { pauseKind } from './lib/site-pause.ts';
import { currentStage, stageVars, takesStageFromPublish } from './lib/site-stage.ts';
import { routeHost, setSiteDomain, withPublicDomain } from './lib/site-domain.ts';
import { runLapseCheck } from './lib/billing-lapse.ts';
import { ownerStripe, syncAllAddonItems } from './lib/billing-addons.ts';
import { countableRequest, purgeViews, recordSource, recordView, viewPath, visitSource } from './lib/page-views.ts';
import { PICK_HEADER, formatPick, pickVersion, recordTryView, runningTestAt } from './lib/try-tests.ts';
import { PREVIEW_HOME_COOKIE, previewAltSlug } from './lib/preview-home.ts';
import { OWNER_PAGES, showcaseGate, showcaseRequest, showcaseSitemap, withCollabHeaders, withJoinHeaders, withMakersImages, withOwnerAdminHeaders, withShowcaseAnalytics } from './lib/showcase.ts';
import { readProvisioned, siteContactScope, withChoicesCleared } from './lib/publish-login-sites.ts';
import { ownerSecretFrom, readOwnerSession } from './lib/owner-session.ts';

import { listedSlugs, pullMarket } from './lib/market.ts';
import { purgeJoinData } from './lib/join-purge.ts';
import { purgeCardLogins, sweepCardPhotos } from './lib/card-purge.ts';
import { purgeCollab } from './lib/collab-purge.ts';
import { purgeCredits } from './lib/credits.ts';
import { clearOldCreditCopy } from './lib/credits-site-purge.ts';
import { withMakerPhotos } from './lib/maker-csp.ts';
import { purgeReviewPhotos } from './lib/review-photo-purge.ts';
import { sweepQuotePayments } from './lib/quote-stop.ts';
import { giftCardsDaily } from './lib/gift-cards.ts';
import { sweepGiftHolds } from './lib/gift-hold-sweep.ts';
import { settleFirstOrders } from './lib/first-order.ts';
import { cancelPaymentIntent, getStripeEnv, lookupPaymentIntent, stripeAccount } from './lib/stripe.ts';
import { connectConfig } from './lib/stripe-connect.ts';
import { withConnectDatabase } from './lib/stripe-connect-store.ts';
import { liveConnectEventKey, retryConnectEvents } from './lib/stripe-connect-events.ts';
import { PLATFORM_STRIPE_WEBHOOK, SHOP_STRIPE_WEBHOOK, relayStripeConnect } from './lib/stripe-connect-relay.ts';
import { serveStripeBroker, sweepBrokerCheckouts } from './lib/stripe-broker.ts';
import { BROKER_PATH } from './lib/stripe-broker-client.ts';
import { UNKNOWN_SHOP_STAGE, withStripeEnv } from './lib/stripe-mode.ts';
import { endStaleCheckouts, settleShares } from './lib/shop-fee-return.ts';
import { sendMonthlyReports } from './lib/monthly-report-send.ts';
import { dailySearchCleanup } from './lib/search-takedown.ts';
import { pullSearchMonths } from './lib/search-numbers.ts';
import { cfConfig, readDomains, refreshDomains } from './lib/custom-domains.ts';
import { refreshShopRoutes, runShopDomainChecks } from './lib/shop-domain-setup.ts';
import { answerDomainProbe, SHOP_DOMAIN_PROBE_PATH } from './lib/shop-domain-probe.ts';
import { readMail, refreshMail } from './lib/site-mail.ts';
import { loadSiteDetails } from './lib/site-details.ts';
import { loadSiteFeatures } from './lib/site-features.ts';
import { CAMPAIGN_CRON, CART_CRON, CONNECT_RETRY_CRON, SHOP_DOMAIN_CRON } from './lib/crons.ts';
import { remindersOn, sendCartReminders } from './lib/cart-reminders.ts';
import { iconHeaders, iconKeyFor, sandboxSvgUpload } from './lib/site-icons.ts';
import { runCampaigns } from './lib/campaign-run.ts';
import { senderConfigured } from './lib/campaign-sender.ts';
import { ADD_ON_READY } from './lib/hosting-plans.ts';
import { aiCrawlerRefusal, isAiTrainingCrawler } from './lib/ai-crawlers.ts';
import { keepAiCrawlersAway } from './lib/ai-crawler-setting.ts';

/**
 * The provisioned sites for an owner page's form-action (lib/showcase.ts withOwnerAdminHeaders): only once the owner's
 * cookie checks out, so nobody else learns the keys of sites the board made (#101 review). Anything else: none.
 */
export async function ownerProvisioned(request, env) {
  if (!OWNER_PAGES.has(new URL(request.url).pathname)) return [];
  if (!(await readOwnerSession(request.headers.get('cookie'), ownerSecretFrom(env)).catch(() => null))) return [];
  return readProvisioned(env.DB);
}

export * from './.open-next/worker.js';

/** Staging copies (workers.dev previews, sometimes sent to a client) stay out of search engines, except a free trial (TRIAL = "live"). */
const hiddenFromSearch = (env) => env.SHOP_ENV === 'staging' && !(env.PREVIEW === 'open' && env.TRIAL === 'live');
function noindex(res) {
  const tagged = new Response(res.body, res);
  tagged.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return tagged;
}

/** The 301 for an address that moved, or null. The visitor's query (e.g. ?code=) goes along unless the target has its own. */
async function movedTo(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  // The API, the admin, the build's files and the site's asset files are never sent on (lib/redirects.ts).
  if (neverRedirected(url.pathname)) return null;
  const to = await resolveRedirect(env.DB, url.pathname).catch(() => null);
  if (!to) return null;
  const target = new URL(to, url.origin);
  if (target.origin !== url.origin) return null;
  if (!/[?#]/.test(to)) target.search = url.search;
  return new Response(null, { status: 301, headers: { Location: target.href, 'Cache-Control': 'public, max-age=300' } });
}

/**
 * A client site's own domain (lib/site-domain.ts) as this request's address: LEGAL.siteUrl (through setSiteDomain),
 * NEXT_PUBLIC_SITE_URL (canonical, share pictures, robots, sitemap) and the public links in emails. Set on every
 * request from the Worker's own vars, so a removed domain puts the lefthanddev address back at once.
 */
function addressVars(env, { domain, originHost }) {
  setSiteDomain(domain, originHost);
  return { NEXT_PUBLIC_SITE_URL: domain ? `https://${domain}` : env.NEXT_PUBLIC_SITE_URL ?? '' };
}

/**
 * A hosted site turns away AI training crawlers that name themselves (lib/ai-crawlers.ts) while its switch is on
 * (Admin → Settings, on by default: lib/ai-crawler-setting.ts). The switch is read only for such a request, so a
 * person's visit costs nothing, and is kept per isolate for a minute. /robots.txt always answers: a crawler that can't
 * read it takes that as "no rules". publiSH's own site checks its makers pages itself (lib/showcase.ts showcaseGate).
 */
async function refusedAiCrawler(request, env) {
  if (site().showcase || !isAiTrainingCrawler(request.headers.get('user-agent'), request.cf?.verifiedBotCategory)) return null;
  if (new URL(request.url).pathname === '/robots.txt') return null;
  return (await keepAiCrawlersAway(env.DB)) ? aiCrawlerRefusal() : null;
}

/** The request without an x-try-pick header: only this Worker may choose a try-it test's version (lib/try-tests.ts). */
function withoutPick(request) {
  if (!request.headers.has(PICK_HEADER)) return request;
  const headers = new Headers(request.headers);
  headers.delete(PICK_HEADER);
  return new Request(request, { headers });
}

/** A cookie's value from the request, or undefined. */
function cookieValue(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/**
 * A try-it test's version for this page load, at random, and the request that tells the page (lib/try-tests.ts). Only
 * for a page load that is counted as a visit (lib/page-views.ts); everything else gets no pick and sees A. Nor on an
 * open preview's home page while the visitor switched to the other home (lib/preview-home.ts): that page is not the
 * tested one, so it is neither picked nor counted, and its copy is never kept in the edge cache as a version.
 */
async function tryPick(request, env) {
  const path = countableRequest(request);
  if (path === '/' && previewAltSlug(site(), cookieValue(request, PREVIEW_HOME_COOKIE), env)) return { request, pick: null };
  const testId = path ? await runningTestAt(env.DB, path) : null;
  if (!testId) return { request, pick: null };
  const pick = { testId, version: pickVersion() };
  const headers = new Headers(request.headers);
  headers.set(PICK_HEADER, formatPick(pick.testId, pick.version));
  return { request: new Request(request, { headers }), pick };
}

/** Web and cron payments both require an answer from the board. Pages can still use the last known stage. */
function paymentEnv(env, staged) {
  return staged ? { ...env, SHOP_ENV: staged.status.stage ? stageVars(staged.status.stage).SHOP_ENV : UNKNOWN_SHOP_STAGE } : env;
}

/** Cron runs outside OpenNext's request binding setup. These bindings belong to this shop's Worker. */
function withConnectCron(run) {
  return async (event, env, ctx) => {
    // This wrapper runs before worker.scheduled: it too must stay quiet in a scoped test.
    if (siteContactScope(env, process.env).active) return;
    setSiteKey(env.SITE, env.SITE_CONFIG);
    const configured = connectConfig(env);
    if (event?.cron === CONNECT_RETRY_CRON && site().showcase && env.SHOP_ENV === 'showcase') {
      ctx.waitUntil(sweepBrokerCheckouts(env).catch(() => console.error('[stripe-broker] checkout retry failed')));
      return;
    }
    const liveInbox = liveConnectEventKey(env);
    if (event?.cron === CONNECT_RETRY_CRON && !configured && !liveInbox) return;
    const daily = ![CAMPAIGN_CRON, CART_CRON, CONNECT_RETRY_CRON].includes(event?.cron);
    const staged = (daily || configured || liveInbox) && takesStageFromPublish(env) ? await currentStage(env) : null;
    const payments = paymentEnv(env, staged);
    return withStripeEnv(payments, () => withConnectDatabase(env.DB, async () => {
      const key = connectConfig()?.secretKey;
      const liveKey = liveConnectEventKey();
      if (liveKey && liveKey !== key) {
        ctx.waitUntil(retryConnectEvents(env.DB, liveKey).catch(() => console.error('[stripe-connect] live inbox retry failed')));
      }
      let released = Promise.resolve();
      if (key) {
        const retried = retryConnectEvents(env.DB, key).catch(() => console.error('[stripe-connect] inbox retry failed'));
        ctx.waitUntil(retried);
        // End expired checkout reservations and return shares still due after refunds or lost chargebacks.
        const stale = (async () => {
          const ended = await endStaleCheckouts(env.DB, { secretKey: key, limit: 20 });
          const shares = await settleShares(env.DB, key);
          if (ended.orders || ended.purchases || shares.tried) console.log('[shop-fee]', JSON.stringify({ ended, shares }));
        })().catch((err) => console.error('[shop-fee] scheduled run failed', err?.name ?? 'error'));
        ctx.waitUntil(stale);
        released = Promise.all([retried, stale]);
      }
      return run(event, staged?.status.stage ? { ...env, ...stageVars(staged.status.stage) } : env, ctx, released, staged);
    }));
  };
}

const worker = {
  // Go Live switch first (lib/shop-gate.ts): while the shop is offline, shop pages redirect to /offline
  // for everyone but signed-in admins. Then the anonymous home page is served from the edge cache for up
  // to a minute (see lib/edge-cache.ts).
  // Every answer passes here: an uploaded SVG never runs on the site's origin (lib/site-icons.ts sandboxSvgUpload).
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    const res = await worker.serve(request, env, ctx);
    // A hosted shop's /maker page shows "Made together" photos served by publiSH: img-src adds publiSH's origin there
    // (its TRIAL_STATUS_URL, so staging gets publiSH's staging), never any other host (lib/maker-csp.ts).
    const out = sandboxSvgUpload(path, site().showcase ? res : withMakerPhotos(path, res, env.TRIAL_STATUS_URL));
    if (!siteContactScope(env, process.env).active || !out.headers.get('content-type')?.includes('text/html')) return out;
    // A stale page must not load or submit to the live contact service even before its cache expires.
    const copy = new Response(out.body, out);
    const csp = copy.headers.get('content-security-policy') ?? buildCsp(false, path.startsWith('/demo/') || path.startsWith('/builder/'));
    copy.headers.set('content-security-policy', csp.split(';').map((part) => part.trim().split(/\s+/).filter((token) => token !== 'https://contact.lefthanddev.com').join(' ')).join('; '));
    copy.headers.set('cache-control', 'private, no-store');
    return copy;
  },

  async serve(request, env, ctx) {
    // Nobody sends their own try-it pick (lib/try-tests.ts).
    request = withoutPick(request);
    // Which site this Worker is (lib/sites.ts, or the SITE_CONFIG var for a site made without a build).
    setSiteKey(env.SITE, env.SITE_CONFIG);
    // An address the site used to have (lib/sites.ts previousHosts): the same page on its current one.
    const { host, pathname } = new URL(request.url);
    if (site().showcase && env.SHOP_ENV === 'showcase' && pathname === PLATFORM_STRIPE_WEBHOOK) {
      return relayStripeConnect(request, env);
    }
    if (site().showcase && env.SHOP_ENV === 'showcase' && pathname === BROKER_PATH) return serveStripeBroker(request, env);
    // A copied staging market may contain production photo and shop URLs. Hide that public directory in test scope.
    if (site().showcase && siteContactScope(env, process.env).active && (pathname === '/makers' || pathname.startsWith('/makers/') || pathname === '/api/publish/card' || pathname.startsWith('/api/publish/card/') || pathname === '/api/publish/join')) {
      return new Response('Not available during the test.', { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    if (site().previousHosts?.includes(host)) {
      const to = new URL(request.url);
      to.host = new URL(site().legal.siteUrl).host;
      return Response.redirect(to.href, 301);
    }
    // AI training crawlers, before anything else reads the database or the cache (see refusedAiCrawler).
    const refused = await refusedAiCrawler(request, env);
    if (refused) return refused;
    // A client site whose stage (preview, trial or live) is chosen on publiSH's owner board (lib/site-stage.ts):
    // its stage sets PREVIEW, TRIAL, SHOP_ENV and BILLING for this request and everything after it reads them.
    // The same answer from publiSH also says whether it is paused (used below).
    // The domain is set only once publiSH's answer is in (below), never reset before it: requests run side by side in one
    // Worker, and another request's page must not read the lefthanddev address while this one waits.
    let staged = null;
    if (takesStageFromPublish(env) && !site().showcase) {
      staged = await currentStage(env);
      if (pathname === SHOP_STRIPE_WEBHOOK && request.method === 'POST' && !staged.status.stage) {
        return new Response('Shop stage unavailable', { status: 503 });
      }
      // A site on publiSH's own zone (lib/site-domain.ts withPublicDomain): its fixed address, once the switch var is set.
      staged = { ...staged, domain: withPublicDomain(staged.domain, env, site()) };
      // Confirm that public HTTPS reached the Worker authorized to serve this shop, even while the primary address stays put.
      if (pathname === SHOP_DOMAIN_PROBE_PATH) {
        const domainProbe = await answerDomainProbe(request, staged.domain, env.PUBLISH_HANDOFF_SECRET);
        if (domainProbe) return domainProbe;
      }
      // Which host may do what: the lefthanddev address, the client's own domain, or neither (lib/site-domain.ts).
      const routed = routeHost(request, new URL(site().legal.siteUrl).host, staged.domain, `${site().key}-staging`);
      if (routed) return routed;
      const vars = { ...(staged.stage ? stageVars(staged.stage) : {}), ...addressVars(env, staged.domain) };
      Object.assign(process.env, vars);
      env = { ...env, ...vars };
    }
    // A site's own icons (lib/site-icons.ts), from its uploads, before anyone else's.
    const ownIcon = iconKeyFor(site(), new URL(request.url).pathname);
    if (ownIcon && env.IMAGES && (request.method === 'GET' || request.method === 'HEAD')) {
      const obj = await env.IMAGES.get(ownIcon).catch(() => null);
      if (obj) return new Response(request.method === 'HEAD' ? null : obj.body, { headers: iconHeaders(ownIcon) });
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
    // publiSH's sitemap lists each listed maker's page too, so it is read from the D1 (lib/market.ts).
    if (site().showcase && (request.method === 'GET' || request.method === 'HEAD') && new URL(request.url).pathname === '/sitemap.xml') {
      const map = new Response(showcaseSitemap(await listedSlugs(env.DB)), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
      return hiddenFromSearch(env) ? noindex(map) : map;
    }
    if (site().showcase) {
      const res =
        showcaseGate(request) ??
        withChoicesCleared(request, withCollabHeaders(request, withMakersImages(request, withJoinHeaders(request, withOwnerAdminHeaders(request, withShowcaseAnalytics(await handler.fetch(showcaseRequest(request), env, ctx), new URL(request.url).pathname), { PUBLISH_LOGIN_SITES: env.PUBLISH_LOGIN_SITES === undefined ? process.env.PUBLISH_LOGIN_SITES : env.PUBLISH_LOGIN_SITES }, await ownerProvisioned(request, env))))));
      return hiddenFromSearch(env) ? noindex(res) : res;
    }
    // The site owner's own business details (Admin → Policies → Your details, lib/site-details.ts): read here, at most once
    // a minute, so everything that prints the name, support email, address or day counts (LEGAL) shows them. A failed
    // read keeps what the isolate had.
    await loadSiteDetails(env.DB).catch(() => {});
    // What the owner switched on or off (Admin → Settings, lib/site-features.ts). Admin, class and shopping requests
    // read it fresh, so a switch just made never meets a page that hasn't heard, and nothing is sold after it was turned off.
    await loadSiteFeatures(env.DB, /^\/(api\/)?(admin|classes|class-passes|cart|checkout|gift-cards|quote)(\/|$)/.test(new URL(request.url).pathname)).catch(() => {});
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
    const fetchNext = (req) => withStripeEnv(paymentEnv(env, staged), () => handler.fetch(req, env, ctx));
    const sessionRole = async () => {
      const res = await fetchNext(new Request(new URL('/api/auth/session', request.url), { headers: { cookie: request.headers.get('cookie') ?? '' } }));
      const session = res.ok ? await res.json() : null;
      return session?.user?.role ?? null;
    };
    // An open preview (wrangler var PREVIEW = "open", lib/preview.ts) is for showing a client before launch:
    // no gate, but the Go Live switch itself stays off.
    // /contact is open while offline only where the site's contact page lives (lib/contact-path.ts).
    const gated = env.PREVIEW === 'open' ? null : await gateResponse(request, env.DB, sessionRole, contactPathOf(site()));
    // A try-it test's version for this page load (lib/try-tests.ts), chosen before the edge cache: the home page keeps
    // one cached copy per version, so the 50/50 split holds while it is cached.
    const tried = gated ? { request, pick: null } : await tryPick(request, env);
    const pageRequest = tried.request;
    const tryVariant = tried.pick ? `try-${tried.pick.testId}-${tried.pick.version}` : '';
    // A staged site's home page differs by stage (banner, search tags), so each stage has its own cached copy.
    const res =
      gated ??
      (await withHomeCache(pageRequest, ctx, () => fetchNext(pageRequest), undefined, [staged?.stage ?? '', tryVariant].filter(Boolean).join('.'), siteContactScope(env, process.env).active));
    // An address with no page: if the site used to have one there (a page that moved, or an address of the
    // owner's older site), send the visitor on with a 301 (lib/redirects.ts). A live page always wins, since
    // only a 404 is looked up.
    if (res.status === 404) {
      const moved = await movedTo(request, env);
      if (moved) return moved;
    }
    // Every site counts page loads and where they came from (lib/page-views.ts): numbers per day, page and
    // source, after the answer is sent. No cookie is set and nothing about the visitor is kept.
    const path = viewPath(request, res);
    if (path) {
      const src = visitSource(request);
      ctx.waitUntil(
        Promise.all([
          recordView(env.DB, path),
          src ? recordSource(env.DB, src) : null,
          // The version this page load showed, for its try-it test (only daily totals; lib/try-tests.ts).
          tried.pick ? recordTryView(env.DB, tried.pick.testId, tried.pick.version) : null,
        ]).catch((err) => console.error('[views] not counted', err?.name ?? 'error'))
      );
    }
    // Cloudflare injects its analytics beacon at the edge. Serve hosted sign-in HTML without that rewrite.
    let response = res;
    if (pathname === '/login' && res.headers.get('content-type')?.startsWith('text/html')) {
      response = new Response(res.body, res);
      response.headers.append('Cache-Control', 'no-transform');
    }
    return hiddenFromSearch(env) ? noindex(response) : response;
  },
  // `released`: settles once the stock this trigger's own Stripe jobs give back is back (withConnectCron).
  async scheduled(event, env, ctx, released = Promise.resolve(), staged = null) {
    // withConnectCron has already scheduled the retry. Never run shop mail on this trigger.
    if (event?.cron === CONNECT_RETRY_CRON) return;
    setSiteKey(env.SITE, env.SITE_CONFIG);
    // A scoped test must not run production-facing or data-retention jobs, even if a cron fires unexpectedly.
    if (siteContactScope(env, process.env).active) return;
    // The campaign trigger (every 5 minutes) costs nothing until newsletters are for sale and there is a sender, and never
    // runs on publiSH's own site: no stage
    // lookup, no database, no network (lib/campaign-run.ts checks everything else).
    if (event?.cron === CAMPAIGN_CRON && (site().showcase || !ADD_ON_READY.newsletters || !senderConfigured(env))) return;
    // The cart-reminder trigger (hourly) reads the switch FIRST: while it is off that one read is all it does: no stage
    // lookup, no site details, no writes (lib/cart-reminders.ts).
    // A drop shop's also sends restock alerts for the stock withConnectCron just freed (lib/stock-notifications.ts).
    const remind = event?.cron === CART_CRON && !site().showcase && (await remindersOn(env.DB).catch(() => false));
    if (event?.cron === CART_CRON && !remind && !isDropStore(site())) return;
    // Emails sent from here (reminders, review requests) link to the site's own domain once one is in use.
    if (takesStageFromPublish(env) && !site().showcase) {
      // The same address as a page request (withPublicDomain), so the links in these emails name it too.
      const vars = addressVars(env, withPublicDomain((staged ?? await currentStage(env)).domain, env, site()));
      Object.assign(process.env, vars);
      env = { ...env, ...vars };
    }
    // The emails sent from here (reminders, digests, reports) print the same details as the pages.
    if (!site().showcase) await loadSiteDetails(env.DB, true).catch(() => {});
    if (!site().showcase) await loadSiteFeatures(env.DB, true).catch(() => {});
    const restock = (after) => {
      if (!isDropStore(site())) return;
      ctx.waitUntil(
        after
          .then(() => sendRestockAlertsDaily(env.DB, env))
          .then((n) => n && console.log('[restock] sent', n))
          .catch((err) => console.error('[restock] scheduled run failed', err?.name ?? 'error'))
      );
    };
    // The cart-reminder trigger sends the reminders that are due and (a drop shop) restock alerts, and nothing else.
    if (event?.cron === CART_CRON) {
      restock(released);
      if (!remind) return;
      ctx.waitUntil(
        sendCartReminders(env.DB, env, typeof event.scheduledTime === 'number' ? new Date(event.scheduledTime) : new Date()).then(
          (r) => console.log('[cart-reminders]', JSON.stringify(r)),
          (err) => console.error('[cart-reminders] run failed', err?.name ?? 'error')
        )
      );
      return;
    }
    // The campaign trigger is the email-campaign run and nothing else (lib/crons.ts): the daily jobs below keep running
    // once a day, on the daily trigger. The run itself does nothing while any lock holds (lib/campaign-run.ts).
    if (event?.cron === CAMPAIGN_CRON) {
      if (!site().showcase) {
        ctx.waitUntil(
          runCampaigns(env, { now: typeof event.scheduledTime === 'number' ? new Date(event.scheduledTime) : new Date() }).then(
            (r) => console.log('[campaigns]', JSON.stringify(r.ran ? r : { ran: false, locks: r.locks.map((l) => l.id) })),
            (err) => console.error('[campaigns] run failed', err?.name ?? 'error')
          )
        );
      }
      return;
    }
    // publiSH's Worker keeps only the sandbox's Ask AI counters (lib/rate-limit.ts): drop old ones.
    if (site().showcase) {
      const cutoff = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
      ctx.waitUntil(env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(cutoff).run().catch((err) => console.error('[showcase] purge failed', err)));
      // The invite-only intake keeps a request 90 days (lib/join-purge.ts; the privacy page says so).
      ctx.waitUntil(purgeJoinData(env.DB).catch((err) => console.error('[showcase] join purge failed', err)));
      // The free cards' sign-in links and sessions once they have run out (lib/card-purge.ts).
      ctx.waitUntil(purgeCardLogins(env.DB).catch((err) => console.error('[showcase] card login purge failed', err?.name ?? 'error')));
      // Card photo folders no card uses, once nothing in them is newer than a day (lib/card-purge.ts). The bucket comes
      // from env here: there is no request context in a cron.
      ctx.waitUntil(
        sweepCardPhotos(env.DB, env.MARKET).then(
          (r) => console.log('[cards] photo sweep', JSON.stringify(r)),
          (err) => console.error('[cards] photo sweep failed', err?.name ?? 'error')
        )
      );
      // The makers' collab board: closed posts 90 days after they closed, posts of makers off the directory for 90 days,
      // the reply log after 90 days, and photos no post uses (lib/collab-purge.ts).
      ctx.waitUntil(
        purgeCollab(env.DB, env.MARKET ?? null).then(
          (r) => console.log('[collab] purged', JSON.stringify(r)),
          (err) => console.error('[collab] purge failed', err?.name ?? 'error')
        )
      );
      // "Made together" credits: requests nobody answered in 30 days, declined or removed ones 30 days on, card pieces
      // taken off their card, old asks and nonces, and kept photos no credit points to (lib/credits.ts).
      ctx.waitUntil(
        purgeCredits(env.DB, undefined, env.MARKET ?? null).then(
          (r) => console.log('[credits] purged', JSON.stringify(r)),
          (err) => console.error('[credits] purge failed', err?.name ?? 'error')
        )
      );
      // The owner's ledger: a customer whose payment failed is paused after the grace, taken down after the hold (lib/billing-lapse.ts).
      // Then every subscription's monthly add-on items brought in line (lib/billing-addons.ts), so a missed webhook is put
      // right. An overdue site's add-ons are left on the bill, like its hosting. Quiet without a key.
      ctx.waitUntil(
        runLapseCheck(env.DB)
          .catch((err) => console.error('[lapse] failed', err?.name ?? 'error'))
          .then(() => syncAllAddonItems(env.DB, ownerStripe(env)))
          .then((r) => r && (r.synced || r.failed) && console.log('[billing] add-on items synced', JSON.stringify(r)))
          .catch((err) => console.error('[billing] add-on sync failed', err?.name ?? 'error'))
          // Google Search Console after the lapse check, so a site it just took down has its client's access cleared
          // tonight (lib/search-takedown.ts), with the taken-down retries and old "Release anyway" records.
          .then(() => dailySearchCleanup(env.DB, env))
          .then(
            (r) => console.log('[search-cleanup]', JSON.stringify(r)),
            (err) => console.error('[search-cleanup] failed', err?.name ?? 'error')
          )
      );
      // Client sites' own domains: each verified one is asked about again once a day, so one whose records stopped working
      // goes back to Pending and its site to its lefthanddev address (lib/custom-domains.ts). Quiet without the token.
      ctx.waitUntil(
        readDomains(env.DB)
          .then((d) => refreshDomains(env.DB, cfConfig(env), d, fetch, new Date(), 50))
          .then(() => {
            if (env.SHOP_ENV !== 'staging' && !siteContactScope(env, process.env).active) return refreshShopRoutes(env.DB, env.PUBLISH_HANDOFF_SECRET);
          })
          .catch((err) => console.error('[domains] daily check failed', err?.name ?? 'error'))
      );
      // Client mail domains: looked up again once a day, newsletter domains first, so a domain whose sending records
      // stopped working locks its newsletters within two days (lib/site-mail.ts sendingRecordsGreen) even if nobody
      // opens the board.
      ctx.waitUntil(
        readMail(env.DB)
          // Newsletter domains first: 40 a day keeps up to 80 of them inside the 2-day window (lib/site-mail.ts).
          .then((m) => refreshMail(env.DB, m, fetch, new Date(), 40))
          .catch((err) => console.error('[mail] daily check failed', err?.name ?? 'error'))
      );
      // The makers directory: every hosted site's card, read again once a day over a signed request (lib/market.ts).
      ctx.waitUntil(
        pullMarket(env.DB, env).then(
          (r) => console.log('[market]', JSON.stringify(r)),
          (err) => console.error('[market] pull failed', err?.name ?? 'error')
        )
      );
      // The monthly report to each marketing client, on the 1st (lib/monthly-report-send.ts), after Google Search Console's
      // numbers for last month are read (lib/search-numbers.ts), so the email has them. A failed read never stops it.
      ctx.waitUntil(
        pullSearchMonths(env.DB, env)
          .then(
            (r) => console.log('[search-numbers]', JSON.stringify(r)),
            (err) => console.error('[search-numbers] failed', err?.name ?? 'error')
          )
          .then(() => sendMonthlyReports(env.DB, env))
          .then(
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
    // The shop's copy of its "Made together" credits is emptied once it is too old to show (lib/credits-site-purge.ts).
    ctx.waitUntil(clearOldCreditCopy(env.DB).catch((err) => console.error('[credits] copy purge failed', err?.name ?? 'error')));
    ctx.waitUntil(
      purgeExpiredData(env.DB, { secret: typeof env.AUTH_SECRET === 'string' ? env.AUTH_SECRET : undefined })
        .then(
          (r) => console.log('[retention] purged', JSON.stringify(r)),
          (err) => console.error('[retention] purge failed', err)
        )
        // Scheduled pages and the purge can add or empty the email list: the privacy policy follows
        // (lib/newsletter-policy.ts).
        .then(() => listPolicy(env.DB))
        .then(() => classesPolicy(env.DB, !!site().classes))
    );
    const shopStripe = getStripeEnv();
    const paymentsKnown = !takesStageFromPublish(env) || Boolean(staged?.status.stage);
    // Gift cards (lib/gift-cards.ts): cards due today (site time) go out, a purchase left unpaid for a day is settled
    // with Stripe, and a paid purchase missing its card gets one. Nothing to do on a site without them.
    if (paymentsKnown && !site().showcase && sellsOrSold()) {
      const giftKey = shopStripe.secretKey;
      const giftBase = String(env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
      ctx.waitUntil(
        (/^https:\/\//.test(giftBase) && env.EMAIL
          ? giftCardsDaily(
              env.DB,
              async (to, mail, kind) => {
                let error = null;
                try {
                  await env.EMAIL.send({ from: { ...site().emailFrom }, to, subject: mail.subject, text: mail.text, html: mail.html });
                } catch (err) {
                  error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
                }
                await env.DB.prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, NULL, ?, ?)')
                  .bind(kind, to, error ? 0 : 1, error)
                  .run()
                  .catch(() => {});
                return !error;
              },
              {
                base: giftBase,
                secret: typeof env.AUTH_SECRET === 'string' ? env.AUTH_SECRET : undefined,
                lookup: (pi) => lookupPaymentIntent(pi, giftKey),
                cancel: (pi) => cancelPaymentIntent(pi, giftKey),
                account: () => stripeAccount(giftKey),
              }
            )
          : Promise.resolve(null)
        ).then(
          (r) => r && (r.paid || r.sent || r.failed || r.issued || r.stopped) && console.log('[gift-cards] daily', JSON.stringify(r)),
          (err) => console.error('[gift-cards] daily failed', err?.name ?? 'error')
        )
      );
    }
    // Gift card holds left unpaid for two hours (lib/gift-hold-sweep.ts): settled with Stripe, so the holder's money comes
    // back. Also done where a card is used; this catches cards nobody touches. Nothing to do on a site without gift cards.
    let holds = Promise.resolve();
    if (paymentsKnown && !site().showcase && sellsOrSold()) {
      const holdKey = shopStripe.secretKey;
      holds = sweepGiftHolds(env.DB, {
        lookup: (pi) => lookupPaymentIntent(pi, holdKey),
        cancel: (pi) => cancelPaymentIntent(pi, holdKey),
        account: () => stripeAccount(holdKey),
      }).then(
        (r) => (r.orders || r.bookings) && console.log('[gift-cards] holds', JSON.stringify(r)),
        (err) => console.error('[gift-cards] hold sweep failed', err?.name ?? 'error')
      );
      ctx.waitUntil(holds);
    }
    // "Email me when it's back" (drop shops, lib/stock-notifications.ts): alerts nothing else has sent, after the jobs
    // above that can give stock back.
    restock(Promise.all([released, holds]));
    // First-order discounts not given back yet (lib/first-order.ts): a gift card part that was still held at payment, or a
    // refund Stripe or the save refused. Each is tried again with the same figures and keys, so it is paid once.
    if (paymentsKnown && !site().showcase && sellsOrSold()) {
      ctx.waitUntil(
        settleFirstOrders(env.DB, {
          secretKey: shopStripe.secretKey,
          authSecret: typeof env.AUTH_SECRET === 'string' ? env.AUTH_SECRET : undefined,
        }).then(
          (r) => r.tried && console.log('[first-order] settled', JSON.stringify(r)),
          (err) => console.error('[first-order] sweep failed', err?.name ?? 'error')
        )
      );
    }
    // Quotes that can no longer be paid (cancelled or past their date): their waiting payments are stopped, where Stripe
    // confirms it, including any a failed cancel left (lib/quote-stop.ts).
    if (paymentsKnown) ctx.waitUntil(
      sweepQuotePayments(env.DB, shopStripe.secretKey).then(
        (r) => r.quotes && console.log('[quotes] stopped payments', JSON.stringify(r)),
        (err) => console.error('[quotes] sweep failed', err?.name ?? 'error')
      )
    );
    // Review photos whose review is gone, and files no row names (lib/review-photo-purge.ts).
    ctx.waitUntil(
      purgeReviewPhotos(env.DB, env.IMAGES ?? null).then(
        (r) => (r.rows || r.files) && console.log('[review-photos] purged', JSON.stringify(r)),
        (err) => console.error('[review-photos] purge failed', err?.name ?? 'error')
      )
    );
    // Class passes (lib/class-passes.ts): a purchase left unpaid for a day is settled with Stripe, a paid pass whose email
    // never went out is sent, and tax records a payment or refund couldn't write are brought up to date. Whether classes
    // are on or not: a payment can land after they were switched off. A site that never sold a pass has nothing to do.
    if (paymentsKnown && !site().showcase) {
      const passKey = shopStripe.secretKey;
      const passBase = String(env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
      ctx.waitUntil(
        (/^https:\/\//.test(passBase) && env.EMAIL && passKey
          ? classPassesDaily(
              env.DB,
              async (to, mail, kind) => {
                let error = null;
                try {
                  await env.EMAIL.send({ from: { ...site().emailFrom }, to, subject: mail.subject, text: mail.text, html: mail.html });
                } catch (err) {
                  error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
                }
                await env.DB.prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, NULL, ?, ?)')
                  .bind(kind, to, error ? 0 : 1, error)
                  .run()
                  .catch(() => {});
                return !error;
              },
              {
                base: passBase,
                secret: typeof env.AUTH_SECRET === 'string' ? env.AUTH_SECRET : undefined,
                secretKey: passKey,
                lookup: (pi) => lookupPassPayment(pi, passKey),
                cancel: (pi) => cancelPassPayment(pi, passKey),
                account: () => passStripeAccount(passKey),
              }
            )
          : Promise.resolve(null)
        ).then(
          (r) => r && (r.paid || r.stopped || r.sent || r.failed) && console.log('[class-passes] daily', JSON.stringify(r)),
          (err) => console.error('[class-passes] daily failed', err?.name ?? 'error')
        )
      );
    }
    // Class passes: a booking made with one whose class has ended counts as used (lib/class-pass-booking.ts). Needs no
    // email or Stripe, so it runs wherever the daily job does.
    if (site().classes && !site().showcase) {
      ctx.waitUntil(chargeEndedPassBookings(env.DB).then((n) => n && console.log('[class-passes] charged', n)));
    }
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

const runExistingSchedule = withConnectCron(worker.scheduled);
const siteWorker = {
  ...worker,
  scheduled(event, env, ctx) {
    if (event.cron !== SHOP_DOMAIN_CRON || env.SITE !== 'showcase') return runExistingSchedule(event, env, ctx);
    if (env.SHOP_ENV === 'showcase' && env.DB && !siteContactScope(env, process.env).active) {
      ctx.waitUntil(runShopDomainChecks(env.DB, env).catch((error) => console.error('[shop domain] scheduled checks failed', error?.name)));
    }
  },
};
export default siteWorker;
