import { needsLaunchReview, readLaunchReadiness } from '@/lib/launch-readiness';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { OwnerSignIn, OwnerSites, ownerError } from '@/components/owner/OwnerAdmin';
import { publishLhdConfig } from '@/lib/publish-lhd';
import { loginSites, publishLoginEnv } from '@/lib/publish-login';
import { TERMS_URL, termsPublic } from '@/lib/hosting-terms';
import { currentOwner, ownerEnv, ownerSecret } from '@/lib/publish-owner';
import { ownerSiteRows, provisionedRows, reachability, setupProgress, stageFromBoard, visitTotals } from '@/lib/publish-owner-sites';
import { blankSite, editorEmailOf, longDate, messageFor, PASSWORD_PLACEHOLDER, readLedger, stageFor, stageOf } from '@/lib/trials';
import { cfConfig, markInUse, readDomains, refreshDomains } from '@/lib/custom-domains';
import { readMail, refreshMail } from '@/lib/site-mail';
import { propertyFor, readSearch, releaseOrphans, searchOpen } from '@/lib/search-console';
import { searchAccount } from '@/lib/google-auth';
import { openPassword, readSealedLogins, showsPreviewLogin } from '@/lib/preview-login';
import { readFlash } from '@/lib/billing-flash';
import { stripeMode } from '@/lib/billing-stripe';
import { getD1 } from '@/lib/db';
import { hasOrderPolicies, hasShop } from '@/lib/legal';
import { auth } from '@/lib/auth/config';
import { readOwnerHome } from '@/lib/admin-home';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getShopStatus } from '@/lib/go-live';
import { readTour } from '@/lib/make-it-yours-data';
import { canAskToOpen, openRequestMode } from '@/lib/open-site';
import { getProfile } from '@/lib/site-profile';
import OwnerHomePage from '@/components/admin-ui/OwnerHomePage';
import type { TrialCard } from '@/components/owner/OwnerAdmin';
import { site, siteTimeZone } from '@/lib/site';
import { isOpenPreview, isTrial } from '@/lib/preview';
import AddSiteForm from '@/components/owner/AddSiteForm';
import JoinBoard, { type BoardRequest, type TemplateGroup } from '@/components/owner/JoinBoard';
import { KIND_LABELS, TONE_LABELS } from '@/lib/join-constants';
import { listRequests, openInvites } from '@/lib/join';
import { buildRequestFile, provisionCommand } from '@/lib/join-request';
import { TEMPLATE_CATEGORIES, TEMPLATES } from '@/components/site-sections/templates';
import { RUNTIME_TEMPLATE_KEYS } from '@/lib/site-config';
import { readSignIns, signInLine } from '@/lib/sign-in-status';
import { readProvisioned, siteContactScope } from '@/lib/publish-login-sites';

export const dynamic = 'force-dynamic';

// A client's own site: Home (components/admin-ui/OwnerHomePage.tsx). One next step, then what is new. It used to send
// each site somewhere else (Get started, Orders, Products or Pages), so an owner never had one place to come back to.
async function ownerHome() {
  const session = await auth();
  if (!session || session.user?.role !== 'admin') redirect('/login?callbackUrl=/admin');
  const db = getD1();
  const s = site();
  const preview = isOpenPreview();
  const [home, stored, status, openMode] = await Promise.all([
    readOwnerHome(db, s),
    getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://')),
    getShopStatus(db),
    canAskToOpen() ? openRequestMode(db).catch(() => 'direct' as const) : null,
  ]);
  const tour = stored.failed ? null : await readTour(db, stored.profile);
  return (
    <OwnerHomePage
      home={home}
      tz={siteTimeZone()}
      tour={tour}
      needsDetails={preview && !tour && !stored.failed && !stored.submittedAt}
      openAsked={openMode === 'sent'}
      canOpen={openMode === 'direct' || openMode === 'manual'}
      state={isTrial() ? 'live' : preview ? 'preview' : status.live ? 'live' : 'offline'}
      has={{ classes: !!s.classes, products: hasShop(s), orders: hasShop(s) && (hasOrderPolicies(s) || home.toPack > 0) }}
    />
  );
}

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Owner', robots: { index: false, follow: false } } : { title: 'Home' };
}

// A client's site opens on its Home.
// publiSH's own site (showcase): the platform owner's page (lib/publish-owner.ts).
export default async function AdminRootPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) return ownerHome();
  const q = (await searchParams) ?? {};
  const code = typeof q.error === 'string' ? q.error : undefined;
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) {
    const ready = Boolean(ownerSecret() && publishLhdConfig(publishLoginEnv()));
    return <OwnerSignIn error={ownerError(code)} notice={q.signed_out ? 'Signed out.' : undefined} ready={ready} />;
  }
  // One card per site: its address is the live one when it has one, else its staging preview.
  const ledger = await readLedger(getD1());
  const loginEnv = publishLoginEnv();
  const scope = siteContactScope(loginEnv);
  // The built-in sites, then the ones provisioned without a build (the ledger lists those).
  const allRows = [...ownerSiteRows(), ...provisionedRows(ledger)];
  // A scoped test board exposes only configured test sites and their test addresses, including direct links.
  const rows = scope.active ? allRows.flatMap((r, i) => {
    const base = scope.base(r.key, r.url);
    return base && allRows.findIndex((x) => x.key === r.key) === i ? [{ ...r, url: base }] : [];
  }) : allRows;
  // Each site's ways in (lib/sign-in-status.ts), asked with the shared secret alongside its reachability.
  const provisioned = await readProvisioned(getD1());
  const [reach, signIns] = await Promise.all([reachability(rows, fetch, scope), readSignIns(rows, loginSites(loginEnv, provisioned), loginEnv.PUBLISH_HANDOFF_SECRET, fetch, scope.active)]);
  // A taken-down site has no sign-in to speak of (no misleading "missing secret" line).
  const signIn = rows.map((r, i) => (ledger.get(r.key)?.status === 'taken_down' ? null : signInLine(r, signIns[i])));
  // A Stripe link the owner just asked for (app/api/publish/owner/billing), shown to copy. Only what that
  // route signed a moment ago counts: an address someone wrote into a link and sent to the owner shows nothing.
  const flash = await readFlash(q, ownerSecret());
  const made = flash?.url ? { url: flash.url, site: flash.site, kind: flash.made } : undefined;
  const why = flash?.why ?? '';
  const stripe = stripeMode((process.env as Record<string, string | undefined>).PUBLISH_STRIPE_SECRET_KEY);
  // Preview passwords the owner can resend (lib/preview-login.ts): opened here, for the signed-in owner only.
  const sealed = await readSealedLogins(getD1());
  const loginKey = (process.env as Record<string, string | undefined>).PREVIEW_LOGIN_KEY;
  // Client sites' own domains (lib/custom-domains.ts): pending ones are asked about again (at most once a minute, verified ones
  // once a day), and a
  // verified one on a live site becomes its address (the owner's decision 2). Read again after both.
  const cf = cfConfig(ownerEnv());
  if (!scope.active) {
    await refreshDomains(getD1(), cf, await readDomains(getD1()));
    for (const [key, d] of await readDomains(getD1())) if (d.status === 'verified' && !d.inUseAt) await markInUse(getD1(), key, stageFor(ledger.get(key)));
  }
  const domains = await readDomains(getD1());
  // Client sites' mailboxes (lib/site-mail.ts): each mail domain's DNS looked up again at most once a minute. Read
  // separately from the domains: a mailbox stays when its website domain is removed.
  if (!scope.active) await refreshMail(getD1(), await readMail(getD1()));
  const mail = await readMail(getD1());
  // Google Search Console (lib/search-console.ts): read only; Google is asked only from its buttons.
  // A row for an own domain the site no longer has goes first: the retry if a domain removal's release failed.
  if (!scope.active) await releaseOrphans(getD1()).catch((e) => console.error('[search] orphans failed', (e as { name?: string })?.name ?? 'error'));
  const search = await readSearch(getD1());
  const searchReady = searchAccount(ownerEnv()) !== null;
  const now = new Date();
  const cards: TrialCard[] = [];
  // Visits, for the sites whose trial is running (their own address answers with one number).
  const counted = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i && ledger.get(r.key)?.status === 'trial');
  const totals = await visitTotals(counted.map((r) => scope.base(r.key, r.url.replace(/\/$/, ''))));
  const visitsOf = (key: string) => totals[counted.findIndex((r) => r.key === key)] ?? null;
  // How far previews and trials are with Get started (their own /api/publish/progress, counts only).
  const pending = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i && ['preview', 'trial'].includes((ledger.get(r.key)?.status ?? 'preview')) && ledger.has(r.key));
  const launching = rows.filter((r) => {
    const current = ledger.get(r.key);
    return !r.staging && current && needsLaunchReview(Boolean(r.provisioned || stageFromBoard(r.key)), current);
  });
  const [progress, readiness] = await Promise.all([
    setupProgress(pending.map((r) => scope.base(r.key, r.url.replace(/\/$/, '')))),
    Promise.all(launching.map(async (r) => { const base = scope.base(r.key, r.url); return [r.key, base ? await readLaunchReadiness(base) : null] as const; })),
  ]);
  const launchByKey = new Map(readiness);
  const setupOf = (key: string) => progress[pending.findIndex((r) => r.key === key)] ?? null;
  for (const r of rows) {
    if (cards.some((c) => c.key === r.key)) continue;
    const tracked = ledger.has(r.key);
    const s = ledger.get(r.key) ?? blankSite(r.key);
    const stage = stageOf(s, now);
    const email = editorEmailOf(s);
    const base = r.url.replace(/\/$/, '');
    // A Stripe link made a moment ago for THIS site fills its slot in the note it belongs to.
    const links = made && made.site === r.key ? (made.kind === 'setup_invoice' ? { invoice: made.url } : made.kind === 'card_link' ? { card: made.url } : undefined) : undefined;
    const password = showsPreviewLogin(s.status) ? await openPassword(loginKey, sealed.get(r.key) ?? '') : null;
    const input = { siteName: s.client || r.name, url: base, editorUrl: `${base}/admin`, email, endsAt: s.trialEndsAt, plan: s.plan, status: s.status, pastDueSince: s.pastDueSince, links, termsUrl: termsPublic(ownerEnv()) ? TERMS_URL : undefined };
    cards.push({
      key: r.key,
      name: r.name.replace(/ staging$/, ''),
      url: base,
      editorUrl: `${base}/admin`,
      site: s,
      tracked,
      visits: s.status === 'trial' ? visitsOf(r.key) : undefined,
      setup: pending.some((p) => p.key === r.key) ? setupOf(r.key) : undefined,
      stage,
      launch: launchByKey.get(r.key),
      message: tracked && stage.message ? (password ? messageFor(stage.message, input).replace(PASSWORD_PLACEHOLDER, password) : messageFor(stage.message, input)) : null,
      password: password ?? undefined,
      stageFromBoard: r.provisioned ? true : stageFromBoard(r.key),
      provisioned: r.provisioned,
      // Only a site whose stage is the board's serves a client domain (docs/custom-domains-design.md).
      domain: r.provisioned || stageFromBoard(r.key) ? (domains.get(r.key) ?? null) : undefined,
      domainReady: Boolean(cf),
      mail: r.provisioned || stageFromBoard(r.key) ? (mail.get(r.key) ?? null) : undefined,
      search:
        r.provisioned || stageFromBoard(r.key)
          ? { row: search.get(r.key) ?? null, property: propertyFor(base, domains.get(r.key) ?? null)?.property ?? null, open: searchOpen(s.status), ready: searchReady }
          : undefined,
      messageTitle: { invite: 'Message to send', reminder: 'Reminder to send', ended: 'Trial-ended note to send', setup: 'Setup-fee note to send', payment: 'Payment reminder to send' }[stage.message ?? 'invite'],
      endsOn: s.trialEndsAt ? longDate(s.trialEndsAt) : '',
      email,
    });
  }
  const saved = typeof q.saved === 'string' ? q.saved : undefined;
  const error = ownerError(code);
  const join = (
    <>
      {scope.active && <p role="status">Test scope is on. Checks are limited to the configured test sites; other sites are not checked.</p>}
      {await joinBoard()}
      <AddSiteForm />
    </>
  );
  return <OwnerSites extra={join} owner={owner} rows={rows} reach={reach} signIn={signIn} error={error && code === 'billing_failed' && why ? `${error} Stripe said: “${why}” Try again; if a card was declined, ask the client for another one.` : error} errorSite={code?.startsWith('billing_') || code?.startsWith('password_') || code?.startsWith('domain_') || code?.startsWith('mail_') || code?.startsWith('search_') || code?.startsWith('launch_') || code === 'trial_failed' ? flash?.site || (typeof q.site === 'string' && rows.some((r) => r.key === q.site) ? q.site : undefined) : undefined} did={typeof q.did === 'string' ? q.did.slice(0, 16) : undefined} typedAmount={code === 'billing_amount' && typeof q.amount === 'string' ? q.amount.slice(0, 24) : undefined} cards={cards} saved={saved} stripe={stripe} made={made} />;
}

/** The invite-only intake's board (lib/join.ts). A failed read says so here rather than breaking the page. */
async function joinBoard() {
  try {
    const db = getD1();
    const [requests, open] = await Promise.all([listRequests(db), openInvites(db)]);
    const staging = ownerEnv().SHOP_ENV === 'staging';
    const rows: BoardRequest[] = requests.map((r) => ({
      id: r.id,
      createdOn: r.createdAt.slice(0, 10),
      status: r.status,
      name: r.answers.name,
      email: r.answers.email,
      kind: r.answers.kind,
      kindLabel: KIND_LABELS[r.answers.kind],
      offer: r.answers.offer,
      toneLabel: r.answers.tone ? TONE_LABELS[r.answers.tone] : '',
      city: r.answers.city,
      hours: r.answers.hours,
      domain: r.answers.ownsDomain ? r.answers.domain : '',
      siteKey: r.siteKey,
      template: r.template,
      command: r.status === 'approved' && r.siteKey
        ? provisionCommand(buildRequestFile({ key: r.siteKey, template: r.template, answers: r.answers }), staging)
        : null,
    }));
    const groups: TemplateGroup[] = TEMPLATE_CATEGORIES.map((c) => ({
      key: c.key,
      label: c.label,
      options: TEMPLATES.filter((t) => t.category === c.key && RUNTIME_TEMPLATE_KEYS.includes(t.key)).map((t) => ({ key: t.key, label: t.label })),
    })).filter((g) => g.options.length > 0);
    return <JoinBoard requests={rows} groups={groups} openInvites={open.length} />;
  } catch (err) {
    console.error('[join] board unavailable', err instanceof Error ? err.name : 'error');
    return <p role="status">The invites and requests board is not available here yet. Its database tables (migration 0072_join) may not be applied on this Worker&rsquo;s database.</p>;
  }
}
