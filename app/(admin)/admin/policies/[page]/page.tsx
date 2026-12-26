import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getSitePolicy } from '@/lib/privacy-policy';
import { isPolicyPage, PAGE_PATH, PAGE_TITLE } from '@/lib/policy-blocks';
import { getPolicyDoc, listPolicyVersions, policyNotices } from '@/lib/policy-docs';
import { hasPolicyPage, tokenValues } from '@/lib/policy-ready-made';
import { policyDate } from '@/lib/privacy-kinds';
import { site } from '@/lib/site';
import PolicyEditor from '@/components/admin-ui/PolicyEditor';
import PolicyCopyButton from '@/components/admin-ui/PolicyCopyButton';
import ui from '../../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Edit a policy' };

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' UTC';

// Admin → Policies → one page (slice 2 of docs/policy-picker-design.md): the owner's own copy of a policy.
export default async function AdminPolicyPage({ params }: { params: Promise<{ page: string }> }) {
  const page = (await params).page;
  if (site().showcase || !isPolicyPage(page) || !hasPolicyPage(page)) notFound();
  const db = getD1();
  const title = PAGE_TITLE[page];
  const [doc, policy] = await Promise.all([getPolicyDoc(db, page), getSitePolicy(db)]);
  const locked = !!policy.lock;
  return (
    <div>
      <div className={ui.head}>
        <div>
          <Link href="/admin/policies" className={ui.back}><ArrowLeft size={14} aria-hidden="true" /> Policies</Link>
          <h1 className={ui.title}>{title}</h1>
          <p className={ui.sub}>
            {doc ? `Your own wording, last saved ${policyDate(doc.editedAt)}. ` : 'This page shows the ready-made policy. '}
            <Link href={PAGE_PATH[page]}>See the page</Link>. These are your words, not legal advice.
          </p>
        </div>
      </div>
      {!doc ? (
        <section className={ui.section} aria-labelledby="no-copy">
          <h2 id="no-copy" className={ui.sectionTitle}>Ready-made</h2>
          {locked ? (
            <p className={ui.help}>Left Hand Dev chose this site’s policy wording, so it cannot be copied here. Ask them if you want your own.</p>
          ) : (
            <>
              <p className={ui.help}>To change the wording, make your own copy of it. It starts as exactly what your page says now.</p>
              <PolicyCopyButton page={page} title={title} />
            </>
          )}
        </section>
      ) : (
        <>
          {locked && <p className={ui.help}>Left Hand Dev chose this site’s policy wording. Your copy is not shown while it is locked, and cannot be edited.</p>}
          {(await policyNotices(db, doc)).map((n) => (
            <p key={n.kind} className={ui.help} role="note" style={{ borderLeft: '3px solid var(--border-strong)', paddingLeft: 10, marginBottom: 12 }}>{n.text}</p>
          ))}
          <PolicyEditor
            page={page}
            title={title}
            initial={doc.blocks}
            values={await tokenValues(db)}
            versions={(await listPolicyVersions(db, page)).map((v) => ({ id: v.id, note: v.note, when: when(v.createdAt) }))}
            readyUrl={`${PAGE_PATH[page]}?pack=${policy.kind}`}
            locked={locked}
          />
        </>
      )}
    </div>
  );
}
