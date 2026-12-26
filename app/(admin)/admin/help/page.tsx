import Link from 'next/link';
import { postThisKey } from '@/lib/post-this';
import { site } from '@/lib/site';
import Choices from '@/components/admin-ui/Choices';
import { LEGAL, hasOrderPolicies } from '@/lib/legal';
import { DELAY_FLAG_DAYS } from '@/lib/admin-orders';
import { DEFAULT_EXPIRY_DAYS } from '@/lib/private-listings';
import ui from '../admin-ui.module.css';
import styles from './help.module.css';

export const metadata = { title: 'Help' };

// The maker's guide, in plain words. The promises behind each step are on the policy pages and in
// docs/RUNBOOK.md (the technical version); the numbers come from lib/legal.ts so they never drift.
export default async function HelpPage() {
  const postThis = !!(await postThisKey().catch(() => null));
  return (
    <div className={styles.page}>
      <div>
        <h1 className={ui.title}>Help</h1>
        <p className={ui.sub}>Choose a topic for step-by-step help.</p>
      </div>

      <details className={styles.topic} open>
        <summary>Changing your site</summary>
        <ol>
          <li>On <Link href="/admin">Home</Link>, tap <strong>Edit my site</strong>. You see your page.</li>
          <li>Tap any words and type. Tap a photo to choose another one.</li>
          <li>Tap <strong>Add</strong> to put in something new. Tap <strong>Parts</strong> to change the order.</li>
          <li>Made a mistake? Tap <strong>Undo</strong>.</li>
          <li>Tap <strong>Preview</strong> to see your page as visitors will. When you like it, tap <strong>Publish</strong>. Nobody sees your changes before that.</li>
        </ol>
        <details className={styles.topic}>
          <summary>More you can do</summary>
          <ul>
            <li>The <strong>Colors</strong> button changes the look of every page at once.</li>
            <li>The three dots at the top have the rest: the menu and footer, a check for mistakes, publishing later and older versions of your page.</li>
            <li>What you save under <strong>Menu and footer</strong> goes on your site right away. Everything else waits for Publish.</li>
            <li>The three dots also have <strong>Other ways to edit</strong>. Your changes come with you, and <strong>Page editor</strong> brings you back.</li>
          </ul>
        </details>
      </details>

      {postThis && (
        <details className={styles.topic}>
          <summary>Posting to social media (Post this)</summary>
          <p>
            A piece, a class, or a page under <Link href="/admin/pages">Pages</Link> has a <strong>Post this</strong> button. Pick
            your channels, write a caption (or press Suggest a caption), and press Make a draft in haSHtag. It makes a draft with
            the photo and a link to the page, tagged so your monthly report counts the visits. Nothing is posted until you open
            haSHtag and schedule it there.
          </p>
          <p>
            The button uses this site&rsquo;s haSHtag key. If you ever change the key in haSHtag, Post this stops working until
            your web host sets the new one here.
          </p>
        </details>
      )}

      {!site().noShop && <details className={styles.topic}>
        <summary>Running your shop</summary>
        <Choices noun="topics">
          <details className={styles.topic}>
            <summary>Your 5-minute daily check</summary>
            <ol>
              <li>Open <Link href="/admin/orders">Orders</Link>. The number on the Orders tab is paid orders you haven&rsquo;t shipped or handed over yet.</li>
              <li>Look for a <strong>Delay notice due</strong> badge: that order was paid {DELAY_FLAG_DAYS} or more days ago and hasn&rsquo;t gone out. See &ldquo;Running late&rdquo; below.</li>
              <li>Check the team inbox (orders@ / hello@): new-order emails, custom print requests and replies from buyers all land there. Each morning you also get one email listing anything that needs you that day, if there is anything.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Adding a product</summary>
            <ol>
              <li>Go to <Link href="/admin/pieces">Products</Link> and tap <strong>Add a product</strong>.</li>
              <li>Add a photo, a name and a price. Say how many you have, or tick <strong>I make it after someone asks for it</strong>. If your shop has groups, pick one.</li>
              <li>Tap <strong>Put it in my shop</strong>. Customers can see it straight away. Not ready? Tap <strong>Save for later</strong> and only you can see it.</li>
              <li><strong>More choices</strong> has the rest: colors, sizes, a printed name, what it is made of and how to look after it.</li>
              <li>To take one out of your shop, open it and choose <strong>Hide or delete this product</strong>.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Starting a new season&rsquo;s menu</summary>
            <ol>
              <li><Link href="/admin/menus">Menus</Link> → <strong>New menu</strong>: title, when it&rsquo;s served, a note from you, the seasonal accent color and the courses (the groups on the menu card).</li>
              <li>Leave it as <strong>Draft</strong> while you add pieces; only you see drafts.</li>
              <li>When it&rsquo;s ready, set it to <strong>Current</strong>. The old menu moves to Past menus automatically, and its pieces can no longer be bought.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Making and shipping an order</summary>
            <ol>
              <li>Open the order. It shows each piece, the options chosen, and a <strong>Print exactly</strong> box for any personalized text. Print that text exactly as typed.</li>
              <li>Choose <strong>Update</strong> and select <strong>Getting ready</strong> when you start. Saving this change emails the buyer.</li>
              <li>Pack it, buy the label, then set <strong>shipped</strong> with the carrier and the tracking number (both are required). The buyer gets the tracking by email.</li>
              <li>Ready-made pieces should leave within {LEGAL.inStockShipDays} business days; made-to-order pieces in about the lead time shown on the piece.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Local pickup</summary>
            <ol>
              <li>In <Link href="/admin/settings">Settings</Link>, put your address and hours in <strong>Private pickup details</strong>. Never put your address in the public note.</li>
              <li>When a pickup order is finished, set it to <strong>ready for pickup</strong>. That emails the buyer your private pickup details.</li>
              <li>When they collect it, choose <strong>Picked up</strong>.</li>
              <li>Orders are held {LEGAL.pickupHoldDays} days after that email. If nobody comes, email them before doing anything; you can offer to ship it if they pay shipping.</li>
            </ol>
          </details>

          {hasOrderPolicies() && <details className={styles.topic}>
            <summary>Discount codes</summary>
            <ol>
              <li>In <Link href="/admin/discounts">Discounts</Link>, make a code: a percent or an amount off the pieces, or free shipping. Shipping and sales tax are never discounted by a percent or amount.</li>
              <li>Every limit is optional: first and last day (the last day counts in full), total uses, once per customer (by email) and a minimum order.</li>
              <li><strong>Copy share link</strong> gives a link that fills the code in at checkout, for a newsletter or a post.</li>
              <li>A use counts when the order is paid, and a refund does not give it back. Two buyers paying at the very same moment can both get the last use.</li>
              <li>Switch a code off to stop it. A code that orders used stays on the list; one nobody used can be deleted.</li>
            </ol>
          </details>}

          <details className={styles.topic}>
            <summary>Running late</summary>
            <p>If an order will be noticeably later than promised, the law expects you to tell the buyer before it&rsquo;s late:</p>
            <ol>
              <li>Reply to their order email with the new date, and say they can wait or cancel for a full refund.</li>
              <li>If they cancel, refund the whole order (see Refunds). The refund emails them; nothing else to do.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Damaged, broken or wrong pieces</summary>
            <p>All sales are final, but a piece reported damaged, defective or wrong within {LEGAL.damageReportDays} days, with a photo, gets a reprint or a refund. Small print variation (layer lines, color shifts, support marks) isn&rsquo;t a defect.</p>
            <ol>
              <li>Check the photo against the order.</li>
              <li>Reply with the fix: reprint it and ship at no cost, or refund it (including its share of shipping).</li>
              <li>If you need the piece back, you pay for the return label.</li>
              <li>Lost parcel: open a claim with the carrier, then reprint or refund.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Refunds</summary>
            <ol>
              <li>Open the order and choose <strong>History</strong>, then <strong>Refund this order</strong>. Choose All remaining or Other amount. Check the amount in the confirmation before you approve it.</li>
              <li>The buyer gets an email; a full refund marks the order refunded.</li>
              <li>Never refund the same order again in the Stripe dashboard. If the page says Stripe accepted it but saving failed, reload and check the refunded amount before trying again.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Custom prints</summary>
            <ol>
              <li>Requests from the Custom prints page arrive in the team inbox. The customer already got an automatic &ldquo;we have your message&rdquo; reply.</li>
              <li>Reply with questions, a sketch and a price. Turn down anything that copies someone else&rsquo;s trademark, character or design.</li>
              <li>Once you agree, go to <Link href="/admin/custom">Custom</Link> → <strong>New listing</strong>: title, price, what you agreed, photos if you have them. The link works for {DEFAULT_EXPIRY_DAYS} days unless you change it.</li>
              <li>Tap <strong>Copy link</strong> and paste it into your reply. They add it to the cart and pay like any piece, with shipping or pickup. You get the usual new-order email, and the listing then says Paid.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Taking the shop offline (holidays, restocking)</summary>
            <ol>
              <li>At the top of <Link href="/admin/settings">Settings</Link>, write your message (for example &ldquo;Back January 5&rdquo;) and tap <strong>Take the shop offline</strong>.</li>
              <li>Visitors see your message and can still send a custom print request. Checkout stops. You can still use the admin and see the whole shop while signed in.</li>
              <li>Tap <strong>Go live</strong> to open again. Either way, everyone sees the change within about a minute. The Live / Offline badge at the top of every admin page always shows which it is.</li>
            </ol>
          </details>

          <details className={styles.topic}>
            <summary>Sales tax</summary>
            <ol>
              <li>Talk to your accountant first, and get your California seller&rsquo;s permit (free, from the CDTFA).</li>
              <li>In your Stripe account: Tax → Settings (your business address), then Tax → Registrations (add California with your permit).</li>
              <li>In <Link href="/admin/settings">Settings → Sales tax</Link>, fill in the pickup address (never shown; pickup orders are taxed there) and tap <strong>Turn on sales tax</strong>.</li>
              <li>From then on, buyers see the tax at checkout before paying, and it&rsquo;s on their receipt and your order email. Stripe keeps the records for filing (Tax → Reports) and charges 0.5% of each taxed order.</li>
              <li>Always refund from the order page here, not in Stripe, so the tax records are corrected too.</li>
            </ol>
          </details>
        </Choices>
      </details>}

      <details className={styles.topic}>
        <summary>Privacy and passwords</summary>
        <details className={styles.topic}>
          <summary>Someone asks for their data, or to be deleted</summary>
          <p>
            Requests through the website show up under <Link href="/admin/privacy-requests">Privacy</Link> already verified. Others
            arrive by email: log them on the same page. You have 45 days. The page has buttons for the common cases; for
            anything else, forward it to your web host, who has the step-by-step (docs/RUNBOOK.md, section 8).
          </p>
        </details>

        <details className={styles.topic}>
          <summary>Your password</summary>
          <p>Change it any time in <Link href="/admin/settings">Settings → Password and downloads</Link>. If you&rsquo;re locked out, ask your web host to reset it.</p>
        </details>
      </details>
    </div>
  );
}
