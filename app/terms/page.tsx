import Link from 'next/link';
import { REVIEW_CONTENT_RULES } from '@/lib/review-rules';
import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { LEGAL } from '@/lib/legal';

export const metadata = { title: 'Terms' };
// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

export default function TermsPage() {
  return (
    <BuiltPage pageKey="terms" title="Terms">
      <LegalPage title="Terms">
        <p>
          These terms cover buying from {LEGAL.businessName} at {LEGAL.siteUrl.replace(/^https:\/\//, '')}. By placing
          an order or creating an account you agree to them, along with our{' '}
          <Link href="/shipping">Shipping and pickup</Link>, <Link href="/returns">Returns</Link> and{' '}
          <Link href="/privacy">Privacy</Link> pages.
        </p>

        <h2>1. Who we are</h2>
        <p>
          {LEGAL.businessName} is a small studio that designs, 3D prints and hand-finishes a seasonal menu of pieces,
          and takes on a few bespoke pieces and repairs. Contact: {LEGAL.supportEmail}.
        </p>

        <h2>2. Orders and prices</h2>
        <ul>
          <li>Prices are in US dollars. Your order is accepted once your payment succeeds and you see the confirmation page and email.</li>
          <li>The total you pay is the pieces plus the shipping shown at checkout. Any sales tax we collect is shown at checkout before you pay.</li>
          <li>
            Menus change with the seasons. A piece is available only while its menu is current and, for limited runs,
            while any remain. If we cannot fill an order (for example the last one sold at the same moment), we refund
            it in full.
          </li>
          <li>If a price on the site is clearly wrong, we may cancel the order and give you a full refund rather than sell at that price.</li>
        </ul>

        <h2>3. Made to order and personalization</h2>
        <p>
          Most pieces are printed after you order; each piece page shows the usual lead time. Personalized text is
          printed exactly as you enter it, so please check it before paying. If an order will be noticeably later than
          shown, we will email you, and you can choose to wait or cancel for a full refund.
        </p>

        <h2>4. The pieces</h2>
        <p>
          Pieces are 3D printed in plastics such as PLA and PETG and finished by hand. Expect fine layer lines and small
          differences from the photos. They are decorative: not toys for young children (small parts), not for food or
          drink, and not for heat beyond what a piece&rsquo;s care notes allow (for example, lanterns are for LED lights
          only). Follow the material and care notes on each piece page.
        </p>

        <h2>5. All sales are final</h2>
        <p>
          We do not accept returns or exchanges for a change of mind. If a piece arrives damaged, defective or not as
          ordered, tell us within {LEGAL.damageReportDays} days of delivery or pickup and we will reprint it or refund
          it, as described on <Link href="/returns">Returns</Link>. This does not limit any rights you have under the law.
        </p>

        <h2>6. Shipping and pickup</h2>
        <p>
          We ship within the US. Ownership and the risk of loss pass to you when the carrier delivers the order, or when
          you collect a pickup order. Pickup orders are held for {LEGAL.pickupHoldDays} days after we email that they are
          ready. Details are on <Link href="/shipping">Shipping and pickup</Link>.
        </p>

        <h2>7. Bespoke pieces and repairs</h2>
        <p>
          Bespoke pieces and repairs start with a message through our form and continue by email. We agree the design, price and
          timing with you before we make anything, and you pay through a Stripe payment link, invoice or a private
          listing we send you. If you send us images, drawings or files to work from, you confirm you have the right to
          let us use them. We may decline any request, including ones that would copy someone else&rsquo;s trademark,
          character or design.
        </p>

        <h2>Reviews</h2>
        <p>
          Only buyers of a delivered order can review it, through the private link we email or while signed in. Reviews
          are published straight away and must be {REVIEW_CONTENT_RULES}. We never remove a review for a low rating. If a
          review breaks these rules we may hide its words (its stars still count), and we may reply publicly. We only
          feature a review elsewhere (the home page, social media) if its author agreed to be quoted, and we never pay or
          reward anyone for a review.
        </p>

        <h2>8. Designs and photos</h2>
        <p>
          The designs, photos and text on this site belong to {LEGAL.businessName} or are used with permission. Buying a
          piece gives you the piece, not the right to copy or sell its design. If you believe something here uses your
          work without permission, email {LEGAL.supportEmail} with the details and we will look into it promptly.
        </p>

        <h2>9. Accounts</h2>
        <p>
          An account is optional. You are responsible for keeping your password private. You can delete your account at
          any time from your account page, as described in our <Link href="/privacy">Privacy</Link> policy.
        </p>

        <h2>10. Payments</h2>
        <p>
          Payments are processed by Stripe. We never see or store your full card number. If you choose to save your
          details with Link, Stripe&rsquo;s own terms cover that account.
        </p>

        <h2>11. Liability</h2>
        <p>
          To the extent the law allows, our total liability for any order is limited to what you paid for it, and we are
          not liable for indirect or consequential losses. Nothing here limits liability that cannot be limited by law.
        </p>

        <h2>12. Law and changes</h2>
        <p>
          These terms are governed by the laws of California. We may update them; the version on this page when you
          place an order applies to that order. Questions: {LEGAL.supportEmail}
          {LEGAL.mailingAddress.startsWith('[') ? '' : `, ${LEGAL.mailingAddress}`}.
        </p>
      </LegalPage>
    </BuiltPage>
  );
}
