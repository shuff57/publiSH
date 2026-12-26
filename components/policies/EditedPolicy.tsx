import BuiltPage from '@/components/site-sections/BuiltPage';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import LegalPage from '@/components/LegalPage';
import PolicyBlocks from '@/components/policies/PolicyBlocks';
import { fillBlocks, PAGE_TITLE, type PolicyPage } from '@/lib/policy-blocks';
import { getPolicyDoc } from '@/lib/policy-docs';
import { tokenValues } from '@/lib/policy-ready-made';
import { policyDate } from '@/lib/privacy-kinds';
import { getSitePolicy } from '@/lib/privacy-policy';

/**
 * The site owner's own copy of a policy page, if there is one (Admin → Policies): the same page frame as the
 * ready-made one (Admin → Pages sections above and below still work), dated the day it was last saved, with the
 * site's details filled in from today's values. Null while the page is the ready-made one, so every page starts
 * with `(await editedPolicy(db, 'terms')) ?? <the ready-made page>`.
 */
const DROP_TITLE: Partial<Record<PolicyPage, string>> = { privacy: 'Privacy Policy', terms: 'Terms of Service', returns: 'Returns & Refunds', shipping: 'Shipping' };

export async function editedPolicy(db: D1Database, page: PolicyPage) {
  // Left Hand Dev locked this site's wording: its ready-made policy shows, whatever copy there may be.
  if ((await getSitePolicy(db)).lock) return null;
  const doc = await getPolicyDoc(db, page);
  if (!doc) return null;
  const blocks = fillBlocks(doc.blocks, await tokenValues(db));
  // A drop shop keeps the headings its visitors know.
  const title = (isDropStore(site()) && DROP_TITLE[page]) || PAGE_TITLE[page];
  return (
    <BuiltPage pageKey={page} title={title}>
      <LegalPage title={title} updated={policyDate(doc.editedAt)}>
        <PolicyBlocks blocks={blocks} />
      </LegalPage>
    </BuiltPage>
  );
}
