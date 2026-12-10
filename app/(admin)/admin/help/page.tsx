import Link from 'next/link';
import { LEGAL, hasOrderPolicies } from '@/lib/legal';
import { DELAY_FLAG_DAYS } from '@/lib/admin-orders';
import { DEFAULT_EXPIRY_DAYS } from '@/lib/private-listings';
import ui from '../admin-ui.module.css';
import styles from './help.module.css';



export const metadata = { title: 'Help' };

// The maker's guide, in plain words. The promises behind each step are on the policy pages and in
// docs/RUNBOOK.md (the technical version); the numbers come from lib/legal.ts so they never drift.
export default function HelpPage() {
  return (
    <div className={styles.page}>
      <div>
        <h1 className={ui.title}>Help</h1>
        <p className={ui.sub}>How to run the shop day to day. Tap a topic to open it.</p>
      </div>

      <details className={styles.topic} open>
        <summary>Your 5-minute daily check</summary>
        <ol>
          <li>Open <Link href="/admin/orders">Orders</Link>. The number on the Orders tab is paid orders you haven&rsquo;t shipped or handed over yet.</li>
          <li>Look for a <strong>Delay notice due</strong> badge: that order was paid {DELAY_FLAG_DAYS} or more days ago and hasn&rsquo;t gone out. See &ldquo;Running late&rdquo; below.</li>
          <li>Check the team inbox (orders@ / hello@): new-order emails, custom print requests and replies from buyers all land there. Each morning you also get one email listing anything that needs you that day, if there is anything.</li>
        </ol>
      </details>

      <details className={styles.topic}>
        <summary>Adding a piece</summary>
        <ol>
          <li>Go to <Link href="/admin/pieces">Pieces</Link> and tap <strong>Add a piece</strong>.</li>
          <li><strong>Photos</strong>: &ldquo;Take photo&rdquo; opens the camera, &ldquo;Choose&rdquo; your library. The first photo is the main one; arrows change the order. Photos are shrunk on your phone before uploading, so it&rsquo;s quick.</li>
          <li><strong>The piece</strong>: name, price, a one-line description, and the story.</li>
          <li><strong>Menu</strong>: which season&rsquo;s menu and course it sits under.</li>
          <li><strong>Stock</strong>: <em>limited</em> (a fixed run, e.g. only 12 made), <em>made to order</em> (printed after someone buys; set the lead time), or <em>in stock</em> (already made).</li>
          <li>Optional: two choices the buyer picks, which you can name (Finish and Size, or Scent and Jar), each with its own extra price, and personalization (e.g. a name, with an extra charge). The first choice shows as colour dots or as names.</li>
          <li>Save. Turn <strong>Visible</strong> off to hide a piece without deleting it.</li>
        </ol>
      </details>

      <details className={styles.topic}>
        <summary>Starting a new season&rsquo;s menu</summary>
        <ol>
          <li><Link href="/admin/menus">Menus</Link> → <strong>New menu</strong>: title, when it&rsquo;s served, a note from you, the seasonal accent colour and the courses (the groups on the menu card).</li>
          <li>Leave it as <strong>Draft</strong> while you add pieces; only you see drafts.</li>
          <li>When it&rsquo;s ready, set it to <strong>Current</strong>. The old menu moves to Past menus automatically, and its pieces can no longer be bought.</li>
        </ol>
      </details>

      <details className={styles.topic}>
        <summary>Making and shipping an order</summary>
        <ol>
          <li>Open the order. It shows each piece, the options chosen, and a <strong>Print exactly</strong> box for any personalized text. Print that text exactly as typed.</li>
          <li>Optional: set the status to <strong>processing</strong> when you start. Every status change emails the buyer.</li>
          <li>Pack it, buy the label, then set <strong>shipped</strong> with the carrier and the tracking number (both are required). The buyer gets the tracking by email.</li>
          <li>Ready-made pieces should leave within {LEGAL.inStockShipDays} business days; made-to-order pieces in about the lead time shown on the piece.</li>
        </ol>
      </details>

      <details className={styles.topic}>
        <summary>Local pickup</summary>
        <ol>
          <li>In <Link href="/admin/settings">Settings</Link>, put your address and hours in <strong>Private pickup details</strong>. Never put your address in the public note.</li>
          <li>When a pickup order is finished, set it to <strong>ready for pickup</strong>. That emails the buyer your private pickup details.</li>
          <li>When they collect it, set <strong>delivered</strong>.</li>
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
        <p>All sales are final, but a piece reported damaged, defective or wrong within {LEGAL.damageReportDays} days, with a photo, gets a reprint or a refund. Small print variation (layer lines, colour shifts, support marks) isn&rsquo;t a defect.</p>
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
          <li>Open the order and use <strong>Refund through Stripe</strong> at the bottom. Leave the amount blank for everything, or type a partial amount.</li>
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

      <details className={styles.topic}>
        <summary>Changing your pages</summary>
        <ol>
          <li>
            Open <Link href="/admin/pages">Pages</Link> and pick Home or The maker. The editor fills the screen: the page is in the
            middle, and the buttons down the left side open <strong>Add</strong>, <strong>Sections</strong>, <strong>Pages</strong>,
            <strong>Style</strong> and <strong>Menus</strong> beside it (press the open one again to give the page more room). Pick a
            section and its settings open on the right. On a phone, use the tabs at the top.
          </li>
          <li>Click any words on the page and type. Photos, buttons and links are changed on the right.</li>
          <li>
            <strong>Add</strong> (or the <strong>+</strong> between two sections on the page, which says where it goes) lists the
            sections you can put in: text, a photo, photo and text, columns (also as <strong>People</strong>, with round photos,
            or <strong>Logos</strong>), a gallery, reviews, a price list, hours and location, questions, a quote, buttons, a
            divider, space, a map, the request form, or shop sections such as the menu card and the guest book. Click one, or drag it onto
            the page right where you want it. Drag sections in the list, or on the page itself (by the name
            tag at the top-left of a section, or any empty part of it), to move them; the arrows next to the name move one place
            at a time. The eye hides one without deleting it.
          </li>
          <li>
            Photos in a gallery, columns, questions and buttons can be dragged on the page too, or by the grip on each one in
            the panel on the right. On a phone, drag them by the small square in their corner.
          </li>
          <li>
            A <strong>Map</strong> shows where a place is: search for the address on the right, pick it from the list, then drag
            the pin on the page if it needs nudging. Visitors see a plain card until they press Show map, so nothing is loaded
            from the map service before that. <strong>Hours and location</strong> works the same way, with your opening
            hours, address and phone beside the map; leave the place empty for no map.
          </li>
          <li>
            <strong>Reviews</strong> are quotes you copy in yourself, for example from Google. Use only the name the customer
            agreed to share. In a <strong>Price list</strong>, a group heading on an item starts a new group (Haircuts,
            Starters); the items under it follow until the next heading.
          </li>
          <li>
            <strong>Checks</strong> on the left lists what could leave visitors out or keep the page from being found: photos
            with no description, buttons that go nowhere, a missing search description or share picture. <strong>Show me</strong>
            opens the part to fix. If something still needs fixing when you press Publish, the editor says so first; you can
            fix it or publish anyway.
          </li>
          <li>
            <strong>Get started</strong> (on a new site, first in the admin menu) has a few questions about the business and a
            four-step checklist. Answers save as they are typed. In the page editor, <strong>Answers → Fill this page</strong> puts
            them into the page you are editing: the name and line at the top, the story, prices, opening hours, photos, reviews
            and questions. Undo takes it back, and nothing changes for visitors until you publish.
          </li>
          <li>
            <strong>Classes</strong> (on sites that teach, in the admin menu): make a class people book on one date, or a
            course booked once for all its dates; add dates, with a Zoom or stream link for online ones. Visitors book at
            /classes and get an email with a private link: their dates, a calendar file, the online link, and Cancel. Cancelling
            a date emails everyone on it. Add phone or walk-in bookings by hand, and download the list as a CSV. A
            <strong> Classes</strong> section shows them on any page. A class can be paid online when booking (with the
            shop&rsquo;s Stripe account; sales tax is added when the shop&rsquo;s Sales tax switch is on): cancelling before its
            cut-off refunds the card, and cancelling a date refunds everyone on it. When a date is full, visitors can join a
            waiting list; the first in line is emailed when seats free up. Everyone booked gets a reminder the day before.
          </li>
          <li>
            <strong>Email sign-up</strong> collects addresses for your email list. Each person gets one email and joins only by
            clicking its link, which also lets them leave later. The list is in <strong>Contacts → Email list</strong>: download it as
            a CSV for your mail service, and take people off there when they ask. While the site offers a sign-up, the privacy
            policy explains the list by itself.
          </li>
          <li>
            The header menu can be dragged into a new order right on the page (computer view). That saves at once for every
            page; it is not part of the page&rsquo;s draft. The same menus, and the footer&rsquo;s, are in <strong>Menus</strong> on
            the left, and Page settings on one of your own pages can put it in the header menu.
          </li>
          <li>Layout (width, columns, photo side and shape, background, spacing) is a set of choices, so pages always fit a phone.</li>
          <li>
            Changes save as a draft by themselves; visitors see nothing until you tap <strong>Publish</strong>. Undo is in the top
            bar; Schedule, History (your last 20 published versions, and the original layout), Page settings and Discard changes
            are under the <strong>&hellip;</strong> button next to Publish.
          </li>
          <li>Pieces, prices and menus still come from Pieces and Menus. The shop sections show them as they are.</li>
          <li>
            <strong>New page</strong> (under Your own pages) makes a page with its own address, such as /gift-guide. It stays
            hidden until you publish it. <strong>Page settings</strong> (in Pages on the left, or under &hellip;) changes the name,
            the address and the line search engines show, or takes the page off the site, or deletes it.
          </li>
          <li>
            Every page is in Pages, and in <strong>Pages</strong> on the left of the editor (or tap the page name at the top), so
            you can go from one to the next without leaving; your changes are saved first. <strong>Piece pages</strong> and <strong>Past menu pages</strong> are one layout each,
            shared by every piece and every past menu: move or hide the photos and Add to cart, the reviews and the other
            pieces, or add your own sections (a care guide, a note about gift wrapping). Each piece still fills in its own
            photos and words in Pieces.
          </li>
          <li>
            On the cart, checkout, account, sign-in and policy pages, the page&rsquo;s own part (marked with a lock) stays as it
            is; you can add sections above or below it.
          </li>
          <li>
            <strong>Style</strong> on the left (or Site style at the top of Pages) sets the colours (dark or light, or your own
            accent colour), the fonts and the button shape for the whole shop. Try them on the page; they go live, for every
            page, when you Publish. A colour that would be hard to read is refused, with a close one that works suggested. The
            admin keeps its own look.
          </li>
          <li>
            <strong>Menus</strong> on the left (or Header and footer menus at the top of Pages) sets the links across the top of
            every page and the middle column of the footer. Pick a page in the link box or type an address, then Save menus; menus
            save at once, apart from Publish. The cart, your account and the
            policy pages always stay in the footer.
          </li>
        </ol>
      </details>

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
        <p>Change it any time in <Link href="/admin/settings">Settings → Your password</Link>. If you&rsquo;re locked out, ask your web host to reset it.</p>
      </details>
    </div>
  );
}
