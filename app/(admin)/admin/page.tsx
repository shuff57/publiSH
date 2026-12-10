import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { OwnerSignIn, OwnerSites, ownerError } from '@/components/owner/OwnerAdmin';
import { publishLhdConfig } from '@/lib/publish-lhd';
import { publishLoginEnv } from '@/lib/publish-login';
import { TERMS_URL, termsPublic } from '@/lib/hosting-terms';
import { currentOwner, ownerEnv, ownerSecret } from '@/lib/publish-owner';
import { ownerSiteRows, provisionedRows, reachability, setupProgress, stageFromBoard, visitTotals } from '@/lib/publish-owner-sites';
import { blankSite, editorEmailOf, longDate, messageFor, PASSWORD_PLACEHOLDER, readLedger, stageFor, stageOf } from '@/lib/trials';
import { cfConfig, markInUse, readDomains, refreshDomains } from '@/lib/custom-domains';
import { openPassword, readSealedLogins, showsPreviewLogin } from '@/lib/preview-login';
import { readFlash } from '@/lib/billing-flash';
import { stripeMode } from '@/lib/billing-stripe';
import { getD1 } from '@/lib/db';
import type { TrialCard } from '@/components/owner/OwnerAdmin';
import { site } from '@/lib/site';
import AddSiteForm from '@/components/owner/AddSiteForm';
import JoinBoard, { type BoardRequest, type TemplateGroup } from '@/components/owner/JoinBoard';
import { KIND_LABELS, TONE_LABELS } from '@/lib/join-constants';
import { listRequests, openInvites } from '@/lib/join';
import { buildRequestFile, provisionCommand } from '@/lib/join-request';
import { TEMPLATE_CATEGORIES, TEMPLATES } from '@/components/site-sections/templates';
import { RUNTIME_TEMPLATE_KEYS } from '@/lib/site-config';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Owner', robots: { index: false, follow: false } } : {};
}

// A hosted site: the admin layout checks the session; the admin home is the pieces list.
// publiSH's own site (showcase): the platform owner's page (lib/publish-owner.ts).
export default async function AdminRootPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) redirect('/admin/pieces');
  const q = (await searchParams) ?? {};
  const code = typeof q.error === 'string' ? q.error : undefined;
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) {
    const ready = Boolean(ownerSecret() && publishLhdConfig(publishLoginEnv()));
    return <OwnerSignIn error={ownerError(code)} notice={q.signed_out ? 'Signed out.' : undefined} ready={ready} />;
  }
  // One card per site: its address is the live one when it has one, else its staging preview.
  const ledger = await readLedger(getD1());
  // The built-in sites, then the ones provisioned without a build (the ledger lists those).
  const rows = [...ownerSiteRows(), ...provisionedRows(ledger)];
  const reach = await reachability(rows);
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
  await refreshDomains(getD1(), cf, await readDomains(getD1()));
  for (const [key, d] of await readDomains(getD1())) if (d.status === 'verified' && !d.inUseAt) await markInUse(getD1(), key, stageFor(ledger.get(key)));
  const domains = await readDomains(getD1());
  const now = new Date();
  const cards: TrialCard[] = [];
  // Visits, for the sites whose trial is running (their own address answers with one number).
  const counted = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i && ledger.get(r.key)?.status === 'trial');
  const totals = await visitTotals(counted.map((r) => r.url.replace(/\/$/, '')));
  const visitsOf = (key: string) => totals[counted.findIndex((r) => r.key === key)] ?? null;
  // How far previews and trials are with Get started (their own /api/publish/progress, counts only).
  const pending = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i && ['preview', 'trial'].includes((ledger.get(r.key)?.status ?? 'preview')) && ledger.has(r.key));
  const progress = await setupProgress(pending.map((r) => r.url.replace(/\/$/, '')));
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
    const input = { siteName: s.client || r.name, url: base, editorUrl: `${base}/admin`, email, endsAt: s.trialEndsAt, plan: s.plan, pastDueSince: s.pastDueSince, links, termsUrl: termsPublic(ownerEnv()) ? TERMS_URL : undefined };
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
      message: tracked && stage.message ? (password ? messageFor(stage.message, input).replace(PASSWORD_PLACEHOLDER, password) : messageFor(stage.message, input)) : null,
      password: password ?? undefined,
      stageFromBoard: r.provisioned ? true : stageFromBoard(r.key),
      provisioned: r.provisioned,
      // Only a site whose stage is the board's serves a client domain (docs/custom-domains-design.md).
      domain: r.provisioned || stageFromBoard(r.key) ? (domains.get(r.key) ?? null) : undefined,
      domainReady: Boolean(cf),
      messageTitle: { invite: 'Message to send', reminder: 'Reminder to send', ended: 'Trial-ended note to send', setup: 'Setup-fee note to send', payment: 'Payment reminder to send' }[stage.message ?? 'invite'],
      endsOn: s.trialEndsAt ? longDate(s.trialEndsAt) : '',
      email,
    });
  }
  const saved = typeof q.saved === 'string' ? q.saved : undefined;
  const error = ownerError(code);
  const join = (
    <>
      {await joinBoard()}
      <AddSiteForm />
    </>
  );
  return <OwnerSites extra={join} owner={owner} rows={rows} reach={reach} error={error && code === 'billing_failed' && why ? `${error} Stripe said: “${why}” Try again; if a card was declined, ask the client for another one.` : error} errorSite={code?.startsWith('billing_') || code?.startsWith('password_') || code?.startsWith('domain_') || code === 'trial_failed' ? flash?.site || (typeof q.site === 'string' && rows.some((r) => r.key === q.site) ? q.site : undefined) : undefined} did={typeof q.did === 'string' ? q.did.slice(0, 16) : undefined} typedAmount={code === 'billing_amount' && typeof q.amount === 'string' ? q.amount.slice(0, 24) : undefined} cards={cards} saved={saved} stripe={stripe} made={made} />;
}

/** The invite-only intake's board (lib/join.ts). A failed read says so here rather than breaking the page. */
async function joinBoard() {
  try {
    const db = getD1();
    const [requests, open] = await Promise.all([listRequests(db), openInvites(db)]);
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
      command: r.status === 'approved' && r.siteKey ? provisionCommand(buildRequestFile({ key: r.siteKey, template: r.template, answers: r.answers })) : null,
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
