import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import { LEGAL, hasOrderPolicies } from '@/lib/legal';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { REVIEW_CONTENT_RULES } from '@/lib/review-rules';
import { isLhdAuthEnabled } from '@/lib/auth/lefthanddev';
import { POLICY_WORDING, type BusinessKind } from '@/lib/privacy-kinds';
import { isDropStore } from '@/lib/storefront';

// The terms' words. Moved out of app/terms/page.tsx so the policy picker can turn them into an editable copy
// (lib/policy-convert.ts): these are plain synchronous functions that return markup, and read LEGAL when called.

/** 4U3D's own terms: a seasonal menu of 3D-printed pieces, bespoke pieces and repairs. */
export function MakerTerms() {
  // LeftHandDev sign-in is on where its two secrets are set (the same check the login page makes).
  const lhd = isLhdAuthEnabled();
  return (
    <LegalPage title="Terms" updated={LEGAL.termsUpdated ?? LEGAL.updated}>
      <p>
        These terms cover buying from {LEGAL.businessName} at {LEGAL.siteUrl.replace(/^https:\/\//, '')}. By placing
        an order or signing in to an account you agree to them, along with our{' '}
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
        reward anyone for a review. You may add one photo for each of the pieces you rate: it shows only once we approve it,
        which we do for any photo that follows the same rules, whatever the rating. A photo we decline is deleted.
      </p>

      <h2>8. Designs and photos</h2>
      <p>
        The designs, photos and text on this site belong to {LEGAL.businessName} or are used with permission. Buying a
        piece gives you the piece, not the right to copy or sell its design. If you believe something here uses your
        work without permission, email {LEGAL.supportEmail} with the details and we will look into it promptly.
      </p>

      <h2>9. Accounts</h2>
      <p>
        An account is optional: you can place an order without one. You can sign in with {lhd ? 'a LeftHandDev account, with ' : ''}an
        email and a password you set on this site, or in any other way the sign-in page offers.
        {lhd && (
          <> LeftHandDev is a separate service run by Left Hand Dev, our host, with its own{' '}
          <a href="https://lefthanddev.com/terms">terms</a> and <a href="https://lefthanddev.com/privacy">privacy policy</a>, which
          apply to that account; these terms cover only what you do here. LeftHandDev accounts are for people 13 or older.</>
        )}{' '}
        You are responsible for keeping your sign-in details private, including any password you set here. The first time
        you sign in, we make your account here, or take over the record made at checkout for an earlier order under the same
        email address, so those orders appear in your account. You can delete your account at any time from your account
        page, as described in our <Link href="/privacy">Privacy</Link> policy. That does not delete any account you use to
        sign in elsewhere, and we cannot delete an account while an order is in progress.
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
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * Any other site's terms, with the parts it really has: checkout and shipping, or orders taken by message
 * (SiteConfig.orderBy); class bookings (SiteConfig.classes); reviews only where there are orders to review.
 */
export function ShopTerms({ kind, preview }: { kind: BusinessKind; preview: boolean }) {
  const s = site();
  const items = shopWords(s).items[1];
  const online = hasOrderPolicies(s);
  const classes = !!s.classes;
  const food = kind === 'food';
  const d = LEGAL.damageReportDays;
  const lhd = isLhdAuthEnabled();
  // A drop shop also takes reviews on its product pages (lib/reviews.ts), from anyone signed in.
  const productReviews = isDropStore(s);
  const agree = [online && 'placing an order', classes && 'booking a class', 'signing in to an account'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' or $1');
  return (
    <LegalPage title="Terms" updated={LEGAL.termsUpdated ?? LEGAL.updated}>
      {preview && (
        <p role="note">
          <strong>Preview of the {POLICY_WORDING[kind].label} wording. Only you can see this.</strong> Your visitors see what is chosen in{' '}
          <Link href="/admin/policies">Admin → Policies</Link>.
        </p>
      )}
      <p>
        These terms cover {online ? 'buying from' : 'using the site of'} {LEGAL.businessName} at{' '}
        {LEGAL.siteUrl.replace(/^https:\/\//, '')}. By {agree} you agree to them, along with our{' '}
        {online && (
          <>
            <Link href="/shipping">Shipping and pickup</Link>, <Link href="/returns">Returns</Link> and{' '}
          </>
        )}
        <Link href="/privacy">Privacy</Link> {online ? 'pages' : 'page'}.
      </p>

      <h2>Who we are</h2>
      <p>
        {LEGAL.businessName}. {cap(s.emailTagline)}. Contact: {LEGAL.supportEmail}.
      </p>

      {online ? (
        <>
          <h2>Orders and prices</h2>
          <ul>
            <li>Prices are in US dollars. Your order is accepted once your payment succeeds and you see the confirmation page and email.</li>
            <li>The total you pay is the {items} plus the shipping shown at checkout. Any sales tax we collect is shown at checkout before you pay.</li>
            <li>
              {cap(items)} are available while they are listed and, for limited runs, while any remain. If we
              cannot fill an order (for example the last one sold at the same moment), we refund it in full.
            </li>
            <li>If a price on the site is clearly wrong, we may cancel the order and give you a full refund rather than sell at that price.</li>
          </ul>

          <h2>Made to order and personalization</h2>
          <p>
            Some {items} are made after you order; their page shows the usual lead time. Personalized text is used exactly
            as you enter it, so please check it before paying. If an order will be noticeably later than shown, we will
            email you, and you can choose to wait or cancel for a full refund.
          </p>

          <h2>All sales are final</h2>
          <p>
            We do not accept returns or exchanges for a change of mind. If an order arrives damaged, defective or not as
            ordered, tell us within {d} days of delivery or pickup and we will replace it or refund it, as described on{' '}
            <Link href="/returns">Returns</Link>. This does not limit any rights you have under the law.
          </p>

          <h2>Shipping and pickup</h2>
          <p>
            We ship within the US. Ownership and the risk of loss pass to you when the carrier delivers the order, or when
            you collect a pickup order. Pickup orders are held for {LEGAL.pickupHoldDays} days after we email that they are
            ready. Details are on <Link href="/shipping">Shipping and pickup</Link>.
          </p>
        </>
      ) : s.noShop ? (
        <>
          <h2>Nothing for sale here</h2>
          <p>
            We don&rsquo;t sell anything or take payments on this site. A gift or payment made through a page we link to
            (a fundraising or donation page) follows that page&rsquo;s own terms.
          </p>
        </>
      ) : (
        <>
          <h2>Ordering</h2>
          <p>
            We don&rsquo;t take orders or payments for {items} on this site. {s.orderBy?.note}{' '}
            <a href={s.orderBy?.href}>{s.orderBy?.label}</a>. Prices shown here are in US dollars; we confirm the price,
            and any tax, before you pay.
          </p>

          <h2>If something is wrong</h2>
          <p>
            {food
              ? 'If something is wrong with your order, tell us as soon as you can and we will make it right.'
              : `If something you ordered is damaged, faulty or not what we agreed, tell us within ${d} days of getting it and we will replace it or refund what you paid. We do not take returns for a change of mind.`}{' '}
            This does not limit any rights you have under the law.
          </p>
        </>
      )}

      {food && (
        <>
          <h2>Allergies and food safety</h2>
          {/* TODO(owner): the restaurant's own allergen and food-safety wording, agreed with them before launch. */}
          <p>[Allergen and food-safety wording: written with {LEGAL.businessName} before the site launches.]</p>
        </>
      )}

      {classes && (
        <>
          <h2>Class bookings</h2>
          <p>
            Each class page shows the price, whether you pay online or at the class, and how many seats are left. Your
            booking email has a private link where you can cancel. A booking paid online is refunded in full if you cancel
            before the cut-off its class page shows (for example, more than 24 hours before it starts); after that it is
            final. If we cancel a class, we
            tell you by email and refund what you paid in full. If a class has an online link, it is only for the people
            who booked.
          </p>
        </>
      )}

      {productReviews && (
        <>
          <h2>Product reviews</h2>
          <p>
            Anyone signed in to an account can write one review for each of the {items}, on its page, whether or not they
            bought it, and can edit or delete it. Reviews and replies are published straight away and must be{' '}
            {REVIEW_CONTENT_RULES}. &ldquo;Verified Purchase&rdquo; means the reviewer had a paid order (not unpaid,
            cancelled or fully refunded) for that item when they posted the review. We check that once, at posting, so a
            later refund or cancellation does not remove it.
          </p>
          <p>
            Signed-in customers can vote a review up or down, and report a review or reply that is not their own. The
            reviewer and we can reply to a review. We never hide or remove a review for a low rating. If a review or reply
            breaks these rules we may hide or remove it: its words and stars are then no longer shown or counted. Once we
            hide one, its author cannot edit, delete or post it again (for a hidden reply, that includes posting another
            reply on the same review, or deleting that review), although deleting your account still removes your reviews and replies. We never pay
            or reward anyone for a review.
          </p>
        </>
      )}

      {online && (
        <>
          <h2>{productReviews ? 'Order reviews (the Guest Book)' : 'Reviews'}</h2>
          <p>
            Only buyers of a delivered order can review it, through the private link we email or while signed in. Reviews
            are published straight away and must be {REVIEW_CONTENT_RULES}. We never remove a review for a low rating. If a
            review breaks these rules we may hide its words (its stars still count), and we may reply publicly. We only
            feature a review elsewhere (the home page, social media) if its author agreed to be quoted, and we never pay or
            reward anyone for a review. You may add one photo for each of the {items} you rate: it shows only once we
            approve it, which we do for any photo that follows the same rules, whatever the rating. A photo we decline is
            deleted.
          </p>
        </>
      )}

      <h2>Photos and text</h2>
      <p>
        The photos and text on this site belong to {LEGAL.businessName} or are used with permission. If you believe
        something here uses your work without permission, email {LEGAL.supportEmail} with the details and we will look
        into it promptly.
      </p>

      <h2>Accounts</h2>
      <p>
        An account is optional: you can place an order without one. You can sign in with {lhd ? 'a LeftHandDev account, with ' : ''}an
        email and a password you set on this site, or in any other way the sign-in page offers.
        {lhd && (
          <> LeftHandDev is a separate service run by Left Hand Dev, our host, with its own{' '}
          <a href="https://lefthanddev.com/terms">terms</a> and <a href="https://lefthanddev.com/privacy">privacy policy</a>, which
          apply to that account; these terms cover only what you do here. LeftHandDev accounts are for people 13 or older.</>
        )}{' '}
        You are responsible for keeping your sign-in details private, including any password you set here. The first time
        you sign in, we make your account here, or take over the record made at checkout for an earlier order under the same
        email address, so those orders appear in your account. You can delete your account at any time from your account
        page, as described in our <Link href="/privacy">Privacy</Link> policy. That does not delete any account you use to
        sign in elsewhere, and we cannot delete an account while an order is in progress.
      </p>

      {(online || classes) && (
        <>
          <h2>Payments</h2>
          <p>
            Payments on this site are processed by Stripe. We never see or store your full card number. If you choose to
            save your details with Link, Stripe&rsquo;s own terms cover that account.
          </p>
        </>
      )}

      <h2>Liability</h2>
      <p>
        To the extent the law allows, our total liability for any {online ? 'order' : 'order or booking'} is limited to
        what you paid for it, and we are not liable for indirect or consequential losses. Nothing here limits liability
        that cannot be limited by law.
      </p>

      <h2>Law and changes</h2>
      <p>
        These terms are governed by the laws of California. We may update them; the version on this page when you{' '}
        {online ? 'place an order' : classes ? 'book' : 'use the site'} applies to that {online ? 'order' : classes ? 'booking' : 'visit'}. Questions:{' '}
        {LEGAL.supportEmail}
        {LEGAL.mailingAddress.startsWith('[') ? '' : `, ${LEGAL.mailingAddress}`}.
      </p>
    </LegalPage>
  );
}
