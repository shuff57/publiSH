import { reportRuntimeEnv } from '@/lib/report-runtime';
import listStyles from '@/components/admin-ui/Choices.module.css';
import Choices from '@/components/admin-ui/Choices';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import PolicyLocksBoard, { type PolicyLockCard } from '@/components/owner/PolicyLocksBoard';
import { currentOwner } from '@/lib/publish-owner';
import { ownerSiteRows } from '@/lib/publish-owner-sites';
import { askSite, ASK_WHY } from '@/lib/policy-lock';
import { reportMaster } from '@/lib/report-client';
import { getD1 } from '@/lib/db';
import { hasOrderPolicies } from '@/lib/legal';
import { DETAIL_LABEL, readStoredDetails } from '@/lib/site-details';
import PolicyDetails, { type DetailField } from '@/components/admin-ui/PolicyDetails';
import { POLICY_PACKS } from '@/lib/policy-packs';
import { getSitePolicy } from '@/lib/privacy-policy';
import { TRY_PART_UPDATED, policyDate, policyUpdated, policyWording } from '@/lib/privacy-kinds';
import { site } from '@/lib/site';
import PolicyPicker from '@/components/admin-ui/PolicyPicker';
import PolicyCopyButton from '@/components/admin-ui/PolicyCopyButton';
import Link from 'next/link';
import { listPolicyDocs } from '@/lib/policy-docs';
import { hasPolicyPage } from '@/lib/policy-ready-made';
import { PAGE_PATH, PAGE_TITLE, POLICY_PAGES } from '@/lib/policy-blocks';
import ui from '../admin-ui.module.css';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Policies' };


// Admin → Policies (docs/policy-picker-design.md): the ready-made wording a site owner can pick for the
// policy pages. Its business details underneath; the platform owner can lock the choice (lib/sites.ts policyLock).
export default async function AdminPoliciesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = site();
  if (s.showcase) return OwnerPolicies(await searchParams);
  const [policy, docs] = await Promise.all([getSitePolicy(getD1()), listPolicyDocs(getD1())]);
  const pack = POLICY_PACKS.find((p) => p.kind === policy.kind) ?? POLICY_PACKS[0];
  const template = POLICY_PACKS.find((p) => p.kind === (policy.templateKind ?? s.businessKind)) ?? pack;
  const w = policyWording(policy.kind, s.shopWords);
  const who =
    policy.by === 'lock' ? 'Chosen by Left Hand Dev.' : policy.by === 'pick' ? 'Chosen by you.' : 'Following your Home template (the kind of business it was made for).';
  // The terms' sentences that differ by kind are not on a maker site's terms (4U3D's own, written once).
  const readable = [{ path: '/privacy', label: 'privacy page' }, ...(s.shopWords === 'menu' ? [] : [{ path: '/terms', label: 'terms' }])];
  const stored = (await readStoredDetails(getD1())) ?? {};
  const std = site().legal;
  const days = hasOrderPolicies();
  const fields: DetailField[] = [
    { key: 'businessName', label: DETAIL_LABEL.businessName, standard: std.businessName, value: stored.businessName ?? '', kind: 'text', identity: true },
    { key: 'supportEmail', label: DETAIL_LABEL.supportEmail, standard: std.supportEmail, value: stored.supportEmail ?? '', kind: 'email', identity: true },
    { key: 'mailingAddress', label: DETAIL_LABEL.mailingAddress, standard: std.mailingAddress, value: stored.mailingAddress ?? '', kind: 'text' },
    ...(days
      ? ([
          { key: 'damageReportDays', label: DETAIL_LABEL.damageReportDays, standard: String(std.damageReportDays), value: String(stored.damageReportDays ?? ''), kind: 'days' },
          { key: 'pickupHoldDays', label: DETAIL_LABEL.pickupHoldDays, standard: String(std.pickupHoldDays), value: String(stored.pickupHoldDays ?? ''), kind: 'days' },
          { key: 'inStockShipDays', label: DETAIL_LABEL.inStockShipDays, standard: String(std.inStockShipDays), value: String(stored.inStockShipDays ?? ''), kind: 'days' },
        ] as DetailField[])
      : []),
  ];
  return (
    <div>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Policies</h1>
          <p className={ui.sub}>
            Ready-made wording for your privacy page and terms. Pick the one that suits your business, read it first, and change your mind any time.
            These are ready-made wordings, not legal advice.
          </p>
        </div>
      </div>

      <section className={ui.section} aria-labelledby="in-use">
        <h2 id="in-use" className={ui.sectionTitle}>In use now</h2>
        <p className={ui.help}>
          <strong>{pack.title}.</strong> {who} Your privacy page shows “Last updated {policyUpdated(w, policy.switchedAt, TRY_PART_UPDATED)}”.
        </p>
        {policy.lock && (
          <p className={ui.help}>Left Hand Dev locked this for your site, so it cannot be changed here. Ask them if you want a different one.</p>
        )}
        {policy.pinned && !policy.lock && (
          <p className={ui.help}>Publishing a Home template will not change it now.</p>
        )}
        {!policy.pinned && !policy.lock && (
          <p className={ui.help}>Publishing a Home template of another kind of business switches it. Pick one below to stop that.</p>
        )}
      </section>

      <section className={ui.section} aria-labelledby="packs">
        <h2 id="packs" className={ui.sectionTitle}>Ready-made policies</h2>
        <p className={ui.sectionHelp}>
          One pick covers your privacy page and terms, so they always agree. Shipping and Returns show whenever your site has a checkout.
        </p>
        <PolicyPicker packs={[...POLICY_PACKS]} current={policy.kind} pinned={policy.pinned} locked={!!policy.lock} templateTitle={template.title} readable={readable} />
      </section>

      <section className={ui.section} aria-labelledby="own">
        <h2 id="own" className={ui.sectionTitle}>Your own wording</h2>
        <p className={ui.sectionHelp}>
          Want to change the words? Make your own copy of a page and edit it. From then on that page is yours: we stop updating it, and a pick above no longer changes it.
        </p>
        <Choices as="ul" noun="policies" labels={POLICY_PAGES.filter(hasPolicyPage).map(pg => PAGE_TITLE[pg])} className={listStyles.list}>
          {POLICY_PAGES.filter(hasPolicyPage).map((pg) => {
            const doc = docs.find((d) => d.page === pg);
            return (
              <li key={pg} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                <span>
                  <strong>{PAGE_TITLE[pg]}</strong>{' '}
                  <span className={ui.help}>{doc ? `Your own copy, saved ${policyDate(doc.editedAt)}` : 'Ready-made'}</span>
                </span>
                <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <Link className={ui.ghost} href={PAGE_PATH[pg]}>See the page</Link>
                  {doc ? (
                    <Link className={ui.secondary} href={`/admin/policies/${pg}`}>Edit<span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}> {PAGE_TITLE[pg]}</span></Link>
                  ) : policy.lock ? null : (
                    <PolicyCopyButton page={pg} title={PAGE_TITLE[pg]} />
                  )}
                </span>
              </li>
            );
          })}
        </Choices>
      </section>

      <section className={ui.section} aria-labelledby="details">
        <h2 id="details" className={ui.sectionTitle}>Your details</h2>
        <p className={ui.sectionHelp}>Your policies and every email footer print these. They follow whichever wording you pick, and your own copies pick up a change at once.</p>
        <PolicyDetails fields={fields} locked={!!policy.lock} />
        <p className={ui.help}>The privacy wording was last changed {policyDate(w.updated)}.</p>
      </section>
    </div>
  );
}

// On publiSH's own site this is the owner board's Policies tab (the lock buttons), not a site's picker.
async function OwnerPolicies(q: Record<string, string | string[] | undefined>) {
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) redirect('/admin');
  const master = reportMaster(reportRuntimeEnv(process.env as Record<string, unknown>));
  const scope = siteContactScope(publishLoginEnv());
  const rows = ownerSiteRows().filter((r, i, all) => !r.staging && all.findIndex((x) => x.key === r.key) === i && (!scope.active || scope.base(r.key, r.url) !== null));
  const cards: PolicyLockCard[] = await Promise.all(
    rows.map(async (r) => {
      const base = scope.base(r.key, r.url);
      if (!base) return { key: r.key, name: r.name, url: r.url.replace(/\/$/, ''), state: { ok: false as const, why: 'Not checked: this site is outside the configured test scope.' } };
      const got = await askSite(base, r.key, { op: 'read' }, master);
      return { key: r.key, name: r.name, url: (scope.active ? base : r.url).replace(/\/$/, ''), state: got.ok ? got : { ok: false as const, why: got.error ?? ASK_WHY[got.why] } };
    })
  );
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
  return <>{scope.active && <p role="status">Test scope is on. Only configured test sites are shown.</p>}<PolicyLocksBoard owner={owner} cards={cards} saved={one(q.site) || undefined} did={one(q.did).slice(0, 16) || undefined} error={one(q.error) ? one(q.error).slice(0, 300) : null} locksOff={!master} /></>;
}
