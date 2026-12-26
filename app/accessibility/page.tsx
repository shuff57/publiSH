import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { LEGAL } from '@/lib/legal';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { canonicalAlternates } from '@/lib/canonical';

export async function generateMetadata() {
  return { title: 'Accessibility', ...(await canonicalAlternates('/accessibility')) };
}
// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

export default function AccessibilityPage() {
  // 4U3D's own words (a dark site of pieces); any other site's are about its own look and items.
  const maker = site().shopWords === 'menu';
  const items = shopWords(site()).items[1];
  // A payment form only where people pay on the site: checkout, or classes paid online.
  const payForm = (!site().orderBy && !site().noShop) || !!site().classes;
  return (
    <BuiltPage pageKey="accessibility" title="Accessibility">
      <LegalPage title="Accessibility">
        <h2>Our goal</h2>
        <p>
          We want everyone to be able to browse and buy from {LEGAL.businessName}. We aim to follow the
          Web Content Accessibility Guidelines (WCAG) 2.1 level AA. We are a small {maker ? 'shop' : 'business'}, so some parts of the
          site may not fully meet that yet.
        </p>

        <h2>What we have done</h2>
        <ul>
          <li>Form fields have labels, and error and confirmation messages are announced to screen readers.</li>
          <li>You can reach the main content with a &ldquo;Skip to main content&rdquo; link, and use the site with a keyboard, with a visible focus outline.</li>
          <li>Text and controls are chosen to meet contrast requirements{maker ? ' on the dark background' : ''}.</li>
          <li>Form fields stay at a readable size on phones{payForm ? <>, and the payment form is Stripe&rsquo;s, which is built to be accessible</> : ''}.</li>
          <li>Animations are switched off if your device asks for reduced motion.</li>
        </ul>

        <h2>Known limits</h2>
        <p>
          {maker
            ? 'Photos of the pieces are visual. Each piece also has a written description, material and size notes. If you need help choosing or ordering, email us and we will work with you by email.'
            : `Photos of the ${items} are visual. Each one also has a written description. If you need help choosing or ordering, email us and we will help.`}
        </p>

        <h2>Contact us</h2>
        <p>
          If something on the site is hard to use, or you need information in another format, email{' '}
          <a href={`mailto:${LEGAL.supportEmail}`}>{LEGAL.supportEmail}</a>. Tell us the page and what went wrong.
          We will reply as soon as we can.
        </p>
      </LegalPage>
    </BuiltPage>
  );
}
