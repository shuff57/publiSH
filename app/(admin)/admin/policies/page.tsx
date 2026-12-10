import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { LEGAL, hasOrderPolicies } from '@/lib/legal';
import { POLICY_PACKS } from '@/lib/policy-packs';
import { getSitePolicy } from '@/lib/privacy-policy';
import { policyDate, policyUpdated, policyWording } from '@/lib/privacy-kinds';
import { site } from '@/lib/site';
import PolicyPicker from '@/components/admin-ui/PolicyPicker';
import PolicyCopyButton from '@/components/admin-ui/PolicyCopyButton';
import Link from 'next/link';
import { listPolicyDocs } from '@/lib/policy-docs';
import { hasPolicyPage } from '@/lib/policy-ready-made';
import { PAGE_PATH, PAGE_TITLE, POLICY_PAGES } from '@/lib/policy-blocks';
import ui from '../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Policies' };

const NOT_SET = 'Not set yet. Ask Left Hand Dev.';
const set = (v: string) => (v && !v.startsWith('[') ? v : NOT_SET);

// Admin → Policies (docs/policy-picker-design.md): the ready-made wording a site owner can pick for the
// policy pages. Read-only details underneath; the platform owner can lock the choice (lib/sites.ts policyLock).
export default async function AdminPoliciesPage() {
  const s = site();
  if (s.showcase) notFound();
  const [policy, docs] = await Promise.all([getSitePolicy(getD1()), listPolicyDocs(getD1())]);
  const pack = POLICY_PACKS.find((p) => p.kind === policy.kind) ?? POLICY_PACKS[0];
  const template = POLICY_PACKS.find((p) => p.kind === (policy.templateKind ?? s.businessKind)) ?? pack;
  const w = policyWording(policy.kind, s.shopWords);
  const who =
    policy.by === 'lock' ? 'Chosen by Left Hand Dev.' : policy.by === 'pick' ? 'Chosen by you.' : 'Following your Home template (the kind of business it was made for).';
  // The terms' sentences that differ by kind are not on a maker site's terms (4U3D's own, written once).
  const readable = [{ path: '/privacy', label: 'privacy page' }, ...(s.shopWords === 'menu' ? [] : [{ path: '/terms', label: 'terms' }])];
  const details: [string, string][] = [
    ['Business name', LEGAL.businessName],
    ['Support email', LEGAL.supportEmail],
    ['Mailing address', set(LEGAL.mailingAddress)],
    ...(hasOrderPolicies() ? ([
      ['Report a damaged item within', `${LEGAL.damageReportDays} days`],
      ['Pickup orders held for', `${LEGAL.pickupHoldDays} days`],
      ['In-stock items leave within', `${LEGAL.inStockShipDays} business days`],
    ] as [string, string][]) : []),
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
          <strong>{pack.title}.</strong> {who} Your privacy page shows “Last updated {policyUpdated(w, policy.switchedAt)}”.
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
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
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
        </ul>
      </section>

      <section className={ui.section} aria-labelledby="details">
        <h2 id="details" className={ui.sectionTitle}>Your details</h2>
        <p className={ui.sectionHelp}>The policies fill these in for you. Ask Left Hand Dev to change them.</p>
        <dl>
          {details.map(([k, v]) => (
            <div key={k} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginBottom: 6 }}>
              <dt style={{ minWidth: 220, color: 'var(--text-muted)' }}>{k}</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd>
            </div>
          ))}
        </dl>
        <p className={ui.help}>The privacy wording was last changed {policyDate(w.updated)}.</p>
      </section>
    </div>
  );
}
