import BuiltPage from '@/components/site-sections/BuiltPage';
import LegalPage from '@/components/LegalPage';
import PolicyBlocks from '@/components/policies/PolicyBlocks';
import { fillBlocks, PAGE_TITLE, type PolicyPage } from '@/lib/policy-blocks';
import { getPolicyDoc } from '@/lib/policy-docs';
import { tokenValues } from '@/lib/policy-ready-made';
import { policyDate } from '@/lib/privacy-kinds';
import { site } from '@/lib/site';

/**
 * The site owner's own copy of a policy page, if there is one (Admin → Policies): the same page frame as the
 * ready-made one (Admin → Pages sections above and below still work), dated the day it was last saved, with the
 * site's details filled in from today's values. Null while the page is the ready-made one, so every page starts
 * with `(await editedPolicy(db, 'terms')) ?? <the ready-made page>`.
 */
export async function editedPolicy(db: D1Database, page: PolicyPage) {
  // Left Hand Dev locked this site's wording: its ready-made policy shows, whatever copy there may be.
  if (site().policyLock) return null;
  const doc = await getPolicyDoc(db, page);
  if (!doc) return null;
  const blocks = fillBlocks(doc.blocks, await tokenValues(db));
  return (
    <BuiltPage pageKey={page} title={PAGE_TITLE[page]}>
      <LegalPage title={PAGE_TITLE[page]} updated={policyDate(doc.editedAt)}>
        <PolicyBlocks blocks={blocks} />
      </LegalPage>
    </BuiltPage>
  );
}
