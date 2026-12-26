import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import PublishChrome from '@/components/showcase/PublishChrome';
import { makersLink } from '@/lib/makers-menu';
import { HOSTING_TERMS, termsPlaceholders, termsPublic } from '@/lib/hosting-terms';
import { currentOwner, ownerEnv } from '@/lib/publish-owner';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { themeCss } from '@/lib/site-theme';
import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { site } from '@/lib/site';
import { MakerTerms, ShopTerms } from '@/components/policies/TermsBody';
import { getD1 } from '@/lib/db';
import { editedPolicy } from '@/components/policies/EditedPolicy';
import { getSitePolicy, previewKind } from '@/lib/privacy-policy';
import { canonicalAlternates } from '@/lib/canonical';

// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

// publiSH's own site (showcase) shows its HOSTING terms here (lib/hosting-terms.ts), not a shop's. Until the
// owner has made every choice in them and switched them on, they are a 404 to everyone but the signed-in
// owner, and never indexed.
export async function generateMetadata(): Promise<Metadata> {
  if (!site().showcase) return { title: 'Terms', ...(await canonicalAlternates('/terms')) };
  return { title: 'Hosting terms', robots: termsPublic(ownerEnv()) ? undefined : { index: false, follow: false } };
}

export default async function TermsPage({ searchParams }: { searchParams?: Promise<{ pack?: string }> }) {
  if (site().showcase) return HostingTermsPage();
  // An admin can read the ready-made words (?pack=) even where the owner has their own copy; everyone else gets the copy.
  const preview = await previewKind((await searchParams)?.pack);
  if (!preview) {
    const edited = await editedPolicy(getD1(), 'terms');
    if (edited) return edited;
  }
  if (site().shopWords === 'menu') {
    return (
      <BuiltPage pageKey="terms" title="Terms">
        <MakerTerms />
      </BuiltPage>
    );
  }
  // The pack (Admin → Policies) chooses the sentences that differ by kind of business; an admin can read
  // another pack's here (?pack=food) before choosing it.
  const kind = preview ?? (await getSitePolicy(getD1())).kind;
  return (
    <BuiltPage pageKey="terms" title="Terms">
      <ShopTerms kind={kind} preview={!!preview} />
    </BuiltPage>
  );
}

/** publiSH's hosting terms: public only when switched on and complete; otherwise the signed-in owner's draft, else not found. */
async function HostingTermsPage() {
  const isPublic = termsPublic(ownerEnv());
  const owner = isPublic ? null : await currentOwner((await headers()).get('cookie'));
  if (!isPublic && !owner) notFound();
  const left = termsPlaceholders();
  return (
    <>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
      <PublishChrome current="/terms" makers={await makersLink()}>
        <LegalPage title="Hosting terms" updated={HOSTING_TERMS.updated}>
          {!isPublic && (
            <p role="note">
              <strong>Draft: only you can see this page.</strong> {left.length} choice{left.length === 1 ? '' : 's'} left in [brackets]. It goes public only when none are
              left and <code>PUBLISH_TERMS</code> is set to <code>live</code> on publiSH’s Worker. Edit the words in <code>lib/hosting-terms.ts</code>.
            </p>
          )}
          {HOSTING_TERMS.sections.map((s, i) => (
            <section key={i}>
              {s.heading && <h2>{s.heading}</h2>}
              {s.blocks.map((b, j) => ('p' in b ? <p key={j}>{b.p}</p> : 'h3' in b ? <h3 key={j}>{b.h3}</h3> : (
                <ul key={j}>
                  {b.ul.map((item, k) => <li key={k}>{item}</li>)}
                </ul>
              )))}
            </section>
          ))}
        </LegalPage>
      </PublishChrome>
    </>
  );
}
